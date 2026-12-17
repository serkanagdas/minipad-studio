import threading, json, time, os, sys
from flask import Flask, jsonify, request, send_from_directory, abort
import device as devmod
from device import Device, decode_record, encode_record
from kb_tables import KEYBOARD, CONSUMER

BASE_DIR = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(BASE_DIR, "static")
app = Flask(__name__, static_folder=STATIC_DIR, static_url_path="/static")
LOCK = threading.Lock()

def get_device():
    d = Device()
    d.identify()
    return d

def state_payload(d=None):
    close = False
    if d is None:
        d = get_device(); close = True
    try:
        allrec = d.read_all()
        layers = {}
        for layer in (1,2,3):
            layers[str(layer)] = {}
            for idx in sorted(allrec[layer]):
                rec = allrec[layer][idx]
                dec = decode_record(rec)
                dec["idx"] = idx
                dec["layer"] = layer
                dec["raw"] = bytes(rec).hex()
                # human label helper
                dec["label"] = describe(dec)
                layers[str(layer)][str(idx)] = dec
        return {"connected": True, "pid": f"{d.pid:04X}" if d.pid else None,
                "keynum": d.keynum, "encoders": d.encoders, "layers": layers}
    finally:
        if close: d.close()

MOD_NAMES = [(0x01,"Ctrl"),(0x02,"Shift"),(0x04,"Alt"),(0x08,"Win"),
             (0x10,"RCtrl"),(0x20,"RShift"),(0x40,"RAlt"),(0x80,"RWin")]

def describe(a):
    t = a.get("type")
    if t == 1:
        parts = []
        for p in a.get("pairs", []):
            mods = "+".join(n for bit,n in MOD_NAMES if p["mod"] & bit)
            key = KEYBOARD.get(p["usage"], f"0x{p['usage']:02X}")
            parts.append((mods+"+" if mods else "")+key)
        s = " + ".join(parts) if parts else "(boş)"
    elif t == 2:
        s = CONSUMER.get(a.get("usage"), f"Medya 0x{a.get('usage',0):04X}")
    elif t == 3:
        m = a.get("mouse")
        if m == 1: s = "Mouse Sol"
        elif m == 2: s = "Mouse Orta"
        elif m == 4: s = "Mouse Sağ"
        else:
            wm = a.get("wheel_mod",0)
            mods = "+".join(n for bit,n in [(1,"Ctrl"),(2,"Shift"),(4,"Alt")] if wm & bit)
            s = (mods+"+" if mods else "") + ("Tekerlek Yukarı" if a.get("wheel_dir")==1 else "Tekerlek Aşağı")
    else:
        s = "(boş)"
    if a.get("delay"):
        s += f" · {a['delay']}ms"
    return s

@app.route("/")
def index():
    return send_from_directory(STATIC_DIR, "index.html")

@app.route("/api/tables")
def tables():
    return jsonify({"keyboard": {str(k): v for k,v in KEYBOARD.items()},
                    "consumer": {str(k): v for k,v in CONSUMER.items()}})

@app.route("/api/state")
def api_state():
    with LOCK:
        try:
            return jsonify(state_payload())
        except Exception as e:
            return jsonify({"connected": False, "error": str(e)}), 200

@app.route("/api/apply", methods=["POST"])
def api_apply():
    data = request.get_json(force=True)
    # data: {"actions": {"1|1": {...}, ...}} key = layer|idx ; or {"led": {...}}
    actions = data.get("actions", {})
    led = data.get("led")
    with LOCK:
        d = get_device()
        try:
            changed = {}
            current = d.read_all()
            for key, action in actions.items():
                layer_s, idx_s = key.split("|")
                layer, idx = int(layer_s), int(idx_s)
                base = current[layer].get(idx)
                rec = encode_record(idx, layer, action, base=base)
                if base is None or bytes(rec) != bytes(base):
                    changed.setdefault(layer, {})[idx] = rec
            if changed:
                d.write_records(changed)
            if led:
                layers_led = [1,2,3] if led.get("all_layers", True) else [int(led.get("layer",1))]
                for L in layers_led:
                    d.write_header(L, int(led["led_mode"]), int(led["color"]))
            # verify by re-reading
            payload = state_payload(d)
            payload["applied"] = [f"{l}|{i}" for l, mp in changed.items() for i in mp]
            payload["changed_count"] = sum(len(v) for v in changed.values())
            return jsonify(payload)
        except Exception as e:
            return jsonify({"connected": False, "error": str(e)})
        finally:
            d.close()

@app.route("/api/backup", methods=["GET"])
def api_backup():
    with LOCK:
        d = get_device()
        try:
            allrec = d.read_all()
            prof = {"app": "MiniPad Studio", "vid": "1189", "pid": f"{d.pid:04X}",
                    "keynum": d.keynum, "encoders": d.encoders,
                    "layers": {str(l): {str(i): bytes(r).hex() for i,r in allrec[l].items()} for l in allrec}}
            return jsonify(prof)
        finally:
            d.close()

@app.route("/api/restore", methods=["POST"])
def api_restore():
    data = request.get_json(force=True)
    layers = data.get("layers") or {}
    # validate hex records
    parsed = {}
    for ls, mp in layers.items():
        L = int(ls)
        if L not in (1,2,3): continue
        parsed[L] = {}
        for is_, hx in mp.items():
            idx = int(is_)
            try:
                rec = bytearray.fromhex(hx)
            except Exception:
                continue
            if len(rec) != 50: continue
            rec[1] = idx; rec[2] = L
            if rec[0] not in (0xFD, 0xFE):
                rec[0] = 0xFD
            parsed[L][idx] = bytes(rec)
    if not parsed:
        return jsonify({"ok": False, "error": "Geçerli kayıt bulunamadı"}), 400
    with LOCK:
        d = get_device()
        try:
            current = d.read_all()
            changed = {}
            for L, mp in parsed.items():
                for idx, rec in mp.items():
                    cur = current[L].get(idx)
                    if cur is None or bytes(cur) != rec:
                        changed.setdefault(L, {})[idx] = rec
            if changed:
                d.write_records(changed)
            payload = state_payload(d)
            payload["ok"] = True
            payload["changed_count"] = sum(len(v) for v in changed.values())
            return jsonify(payload)
        except Exception as e:
            return jsonify({"connected": False, "error": str(e)})
        finally:
            d.close()

if __name__ == "__main__":
    import webbrowser, os
    port = int(os.environ.get("MINIKEY_PORT", "8765"))
    threading.Timer(1.0, lambda: webbrowser.open(f"http://127.0.0.1:{port}/")).start()
    app.run(host="127.0.0.1", port=port, threaded=True)
