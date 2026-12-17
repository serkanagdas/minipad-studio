"""Mini macro-pad (VID 1189) HID vendor protocol core.

Reverse engineered from the stock Qt tool (widget.o):
  - Vendor interface: usage_page 0xFF00, usage 0x0001, report id 3.
  - Identify:  write 03 FB FB FB ...  -> read 03 FB <keynum> <encoders> ...
  - Read all:  write 03 FA <keynum> <encoders> <layer> per layer, then read
               keynum reports + 3*encoders reports (streamed by firmware).
  - Write:     write 03 <50-byte record> per changed slot, then per layer
               with changes send commit 03 FD FE FF ... and sleep 200ms.
Record (50 bytes, host form):
  [0]=0xFD key record / 0xFE header, [1]=device idx, [2]=layer(1-3),
  [3]=type (1 keyboard, 2 consumer, 3 mouse), [4:6]=delay ms u16le,
  [9]=pair count, [10:] pairs.
Keyboard pair = (modifier mask, HID usage). Consumer pair0 = u16le usage.
Mouse: [10]=modifier (wheel), [11]=button (1 left,2 middle,4 right,0 wheel),
       [14]=wheel dir (1 up, 0xFF down).
Header slot0 (LED): FE B0 <layer> <led_mode> 0 0 0 0 0 1 <color_hi> <color_packed> ...
Encoder device idx triplets: base16 (base=CW, +1 press, +2 CCW), base19 ...
"""
import time
import hid

VID = 0x1189
PIDS = [0x8842, 0x8840, 0x8850, 0x8830, 0x8831, 0x8832, 0x8833]

def find_vendor_path():
    for pid in PIDS:
        for d in hid.enumerate(VID, pid):
            if d.get("usage_page") == 0xFF00:
                return d["path"], pid
    return None, None

class Device:
    def __init__(self):
        self.path, self.pid = find_vendor_path()
        if not self.path:
            raise RuntimeError("Cihaz bulunamadı (VID 1189). Klavyenin takılı olduğunu kontrol et.")
        self.dev = hid.device()
        self.dev.open_path(self.path)
        self.dev.set_nonblocking(False)
        self.keynum = None
        self.encoders = None

    def close(self):
        try: self.dev.close()
        except Exception: pass

    def _write(self, pkt):
        pkt = bytes(pkt)
        assert len(pkt) == 65, len(pkt)
        n = self.dev.write(pkt)
        if n < 0:
            raise RuntimeError("HID yazma hatası")

    def _read(self, timeout_ms=1000):
        r = self.dev.read(64, timeout_ms=timeout_ms)
        if not r:
            raise RuntimeError("HID okuma zaman aşımı")
        return bytes(r)

    def identify(self):
        self._write([0x03, 0xFB, 0xFB, 0xFB] + [0]*61)
        r = self._read(500)
        # r: 03 FB <keynum> <encoders>
        self.keynum = r[2]
        self.encoders = r[3]
        return self.keynum, self.encoders

    def read_layer_raw(self, layer):
        """Return dict idx->50byte host record (with FD at [0]). layer 1..3"""
        if self.keynum is None:
            self.identify()
        self._write([0x03, 0xFA, self.keynum, self.encoders, layer] + [0]*60)
        n = self.keynum + 3*self.encoders
        out = {}
        for _ in range(n):
            r = self._read(1500)
            # input: 03 FA idx layer type ...  -> host record FD + r[2:51]
            rec = bytes([0xFD]) + r[2:51]
            if len(rec) < 50:
                rec = rec + bytes(50-len(rec))
            out[rec[1]] = bytearray(rec)
        return out

    def read_all(self):
        if self.keynum is None:
            self.identify()
        return {layer: self.read_layer_raw(layer) for layer in (1, 2, 3)}

    def write_records(self, changed):
        """changed: dict layer -> dict idx -> 50byte record (host form).
        Also supports idx 0 header records. Sends commit per layer."""
        for layer in sorted(changed):
            recs = changed[layer]
            if not recs:
                continue
            for idx in sorted(recs):
                rec = bytes(recs[idx])
                assert len(rec) == 50
                self._write(bytes([0x03]) + rec + bytes(64-len(rec)))
                time.sleep(0.01)
            self._write([0x03, 0xFD, 0xFE, 0xFF] + [0]*61)
            time.sleep(0.2)

    def write_header(self, layer, led_mode, color):
        # Slot0 header record, format decoded from SetRgb_Led_Key + the
        # constructor table (this+0x7f8, copied from .data):
        #   FE B0 <layer> 08 00 00 00 00 00 01 00 <(color<<4)|mode> 00...
        # color: 1..7 (Red,Orange,Yellow,Green,Cyan,Blue,Purple)
        # mode:  0..5  (LED Mode0..5)  -- byte[3] is the LED-tab mode id 8.
        rec = bytearray(50)
        rec[0] = 0xFE; rec[1] = 0xB0; rec[2] = layer; rec[3] = 8
        rec[9] = 1
        rec[10] = 0
        rec[11] = ((int(color) & 0x0F) << 4) | (int(led_mode) & 0x0F)
        self.write_records({layer: {0: rec}})

# ---------- record encode / decode ----------

MOD_BITS = [(0x01,"LCtrl"),(0x02,"LShift"),(0x04,"LAlt"),(0x08,"LGui"),
            (0x10,"RCtrl"),(0x20,"RShift"),(0x40,"RAlt"),(0x80,"RGui")]

def decode_record(rec):
    rec = bytes(rec)
    typ = rec[3]
    delay = rec[4] | (rec[5] << 8)
    if typ == 1:
        pairs = []
        for i in range(20):
            mod = rec[10+i*2]; usage = rec[11+i*2] if 11+i*2 < 50 else 0
            if mod == 0 and usage == 0:
                continue
            pairs.append({"mod": mod, "usage": usage})
        return {"type": 1, "delay": delay, "pairs": pairs}
    if typ == 2:
        usage = rec[10] | (rec[11] << 8)
        return {"type": 2, "delay": delay, "usage": usage}
    if typ == 3:
        btn = rec[11]
        if btn in (1, 2, 4):
            return {"type": 3, "delay": delay, "mouse": btn}
        # wheel
        return {"type": 3, "delay": delay, "mouse": 0,
                "wheel_mod": rec[10], "wheel_dir": rec[14]}
    return {"type": typ, "delay": delay, "raw": rec.hex()}

def encode_record(idx, layer, action, base=None):
    """action dict from UI -> 50 byte host record. base: existing record to preserve header bytes."""
    rec = bytearray(base) if base is not None else bytearray(50)
    if len(rec) < 50:
        rec += bytes(50-len(rec))
    rec = bytearray(rec[:50])
    rec[0] = 0xFD; rec[1] = idx; rec[2] = layer
    # clear action area
    for i in range(3, 50):
        rec[i] = 0
    delay = int(action.get("delay") or 0) & 0xFFFF
    # Firmware stores delay u16le at rec[4:6] on read-back, but expects the
    # write packet bytes swapped (hi at [4], lo at [5]) -- verified on device.
    rec[4] = (delay >> 8) & 0xFF; rec[5] = delay & 0xFF
    typ = int(action["type"])
    rec[3] = typ
    if typ == 1:
        pairs = action.get("pairs") or []
        if not pairs and action.get("usage") is not None:
            pairs = [{"mod": action.get("mod", 0), "usage": action["usage"]}]
        pairs = pairs[:20]
        rec[9] = len(pairs)
        for i, p in enumerate(pairs):
            if action.get("_single_modifier") is not None and i == 0:
                p = dict(p); p["mod"] = action["_single_modifier"]
            rec[10+i*2] = p.get("mod", 0) & 0xFF
            rec[11+i*2] = p.get("usage", 0) & 0xFF
    elif typ == 2:
        usage = int(action["usage"]) & 0xFFFF
        rec[9] = 1
        rec[10] = usage & 0xFF; rec[11] = (usage >> 8) & 0xFF
    elif typ == 3:
        rec[9] = 1
        mouse = int(action.get("mouse", 1))
        if mouse in (1, 2, 4):
            rec[11] = mouse
        else:
            rec[10] = int(action.get("wheel_mod", 0)) & 0xFF
            rec[14] = 0xFF if int(action.get("wheel_dir", 1)) < 0 else 1
            rec[11] = 0
    return bytes(rec)

def records_equal(a, b):
    return bytes(a) == bytes(b)
