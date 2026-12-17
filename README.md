# MiniPad Studio

![MiniPad Studio arayüzü](docs/screenshot.png)

12 tuşlu + 2 döner düğmeli mini makro klavye (USB VID `1189`, PID `8842` vb.)
için yapılmış, orijinal üretici yazılımının yerine geçen açık kaynaklı bir
yapılandırma aracı.

Orijinal "12KV2 / 12KV3 kepad tool" yazılımı Qt ile yazılmıştı ve seçenekleri
çok kısıtlıydı. **MiniPad Studio**, cihazın HID vendor protokolünü tersine
mühendislikle çözerek aynı donanımı modern bir web arayüzüyle yönetir.
Ayarlar cihazın üzerinde saklanır; uygulama kapalıken bile tuşlar çalışmaya
devam eder.

## Özellikler

- **3 katman × (12 tuş + 2 döner düğme)** — döner düğmelerde saat yönü,
  saat tersi ve basma konumlarının her biri ayrı atanabilir
- **Gerçekçi döner düğme kontrolleri** — sürükleyerek çevirme, mouse
  tekerleği ve basma hissiyle fiziksel düğme taklidi
- **Klavye tuşları F1–F24** (HID 0x68–0x73 dahil tüm standart tuşlar)
- **Kombinasyonlar** — aynı anda basılan birden çok tuş (örn. `Ctrl+Shift+Z`)
- **Medya tuşları** — ses aç/kapa/kıs, oynatma kontrolleri, tarayıcı ve
  sistem kısayolları
- **Mouse** — sol/orta/sağ tık ve Ctrl/Shift/Alt destekli tekerlek
- **Tuş başına gecikme** (ms)
- **LED kontrolü** — 6 mod, 7 renk; tek tuşla tüm katmanlara uygulanabilir
- **JSON yedek al / geri yükle** — ham cihaz kayıtlarını dosyaya yazar,
  yazma sonrası geri okuyup doğrular

## Hızlı başlangıç

### Seçenek 1: Tek tıkla çalıştır (Windows exe)

`MiniPadStudio.exe` dosyasını çift tıklaman yeterli. Uygulama tarayıcını
<http://127.0.0.1:8765/> adresinde otomatik açar.

> Masaüstünde **MiniPad Studio** kısayolu da oluşturulabilir — exe'yi
> istediğin yere kopyalayıp kısayol yapman yeterli.

### Seçenek 2: Kaynaktan çalıştır

Gereksinim: Python 3.10+ ve takılı bir MiniPad uyumlu cihaz.

```powershell
py -m pip install -r requirements.txt
py app.py
# veya: run.bat
```

## Nasıl çalışır?

Arayüz bir Flask sunucusunun sunduğu yerel bir web sayfasıdır; sunucu,
`hidapi` üzerinden cihazın vendor arayüzüyle (kullanım sayfası `0xFF00`)
konuşur:

| Komut | Anlamı |
|---|---|
| `03 FB FB FB` | Tanımla → cevap: tuş sayısı, döner düğme sayısı |
| `03 FA <tuş> <döner> <katman>` | Katmanın tüm kayıtlarını oku |
| `03 <50 baytlık kayıt>` | Tek tuş kaydını yaz |
| `03 FD FE FF` | Katman onay paketi (yazma commit'i) |
| `FE B0 …` başlık kaydı | LED modu/rengi (katman başına) |

Kayıt biçimi: `[FD] [idx] [katman] [tip] [gecikme] … [çiftler]`, tip
`1`=klavye, `2`=medya (consumer), `3`=mouse. LED başlığı:
`FE B0 <katman> 08 … <renk<<4 | mod>`.

## Proje yapısı

```
app.py          Flask sunucusu + API uçları
device.py       HID protokol çekirdeği (okuma/yazma, kayıt kodlama)
kb_tables.py    Klavye (F13–F24 dahil) ve medya HID kod tabloları
static/         Web arayüzü (index.html, style.css, app.js)
run.bat         Tek tıkla başlatıcı
docs/           Ekran görüntüsü vb.
```

## Notlar

- Tuş numaraları 4 sütun × 3 sıra, soldan sağa/yukarıdan aşağıya varsayılır.
- Döner düğme indeksleri: Döner 1 = CW 16 / basma 17 / CCW 18,
  Döner 2 = CW 19 / basma 20 / CCW 21.
- LED ayarları cihazdan geri okunamaz (orijinal yazılımda da öyle);
  son yazılan ayar geçerlidir.
- Orijinal üretici yazılımı çalışırken cihazı kapatman gerekir.

## Lisans

MIT — bkz. [LICENSE](LICENSE).
