# Sinwa Dtype

แอปสำหรับถอดเสียงไทย–อังกฤษจากไมค์หรือไฟล์ประชุม ประมวลผลในเครื่อง และเปิดหน้าจอผ่านเบราว์เซอร์ที่ localhost

รุ่นต้นแบบนี้มีหน้าพิมพ์ด้วยเสียง หน้าประชุม และหน้าตั้งค่า คีย์ลัด Alt+Shift+D ใช้เมื่อหน้าแอปมีโฟกัส ระบบแสดงบทถอดเสียงเมื่อหยุดอัด แล้วคัดลอกไปวางได้ รายละเอียดเดสก์ท็อปและสถานะทดสอบอยู่ใน [Roadmap](ROADMAP.md) และ [ผลทดสอบ](TEST_REPORT.md)

## Windows Preview

รุ่นทดสอบรองรับ Windows 10 1809 ขึ้นไปและ Windows 11 ชุด x64 ติดตั้ง Python, FFmpeg และโมเดล Paxa/pyannote พร้อมใช้ ส่วนชุด Browser สำหรับ x86/x64 มีโมเดล Paxa รวมในตัวติดตั้ง ดู [วิธีติดตั้งและรายการทดสอบบนเครื่องจริง](windows/README.md)

## ติดตั้งจากซอร์ส

1. ติดตั้ง Python 3.11 หรือ 3.12 และ FFmpeg ให้เรียก `ffmpeg` ได้จากเทอร์มินัล
2. ยอมรับเงื่อนไขของ [Paxa PoopeyASR](https://huggingface.co/paxalabs/paxa-poopeyasr-50m) ด้วยบัญชี Hugging Face ของคุณ หากจะใช้แยกผู้พูด ให้ยอมรับเงื่อนไขของ [pyannote Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) ด้วย
3. สร้าง virtual environment ติดตั้งแพ็กเกจ และเข้าสู่ระบบ Hugging Face

บน Windows PowerShell

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\hf.exe auth login
.\.venv\Scripts\python.exe -m sinwa.server
```

บน Linux หรือ macOS

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/hf auth login
.venv/bin/python -m sinwa.server
```

เปิด http://127.0.0.1:8765 แล้วอนุญาตให้เบราว์เซอร์ใช้ไมค์ ระบบโหลดโมเดลครั้งแรกเมื่อกดถอดเสียง หากต้องการแยกผู้พูด ใช้ `requirements-meetings.txt` แทน `requirements.txt` แอปอ่าน WAV ที่ FFmpeg แปลงไว้แล้วและส่ง waveform ให้ pyannote โดยตรง

หลังดาวน์โหลดโมเดลครบแล้ว สามารถตั้งตัวแปร `HF_HUB_OFFLINE=1` ก่อนเริ่มเซิร์ฟเวอร์เพื่อให้ Hugging Face ใช้ cache เท่านั้น กำหนดพอร์ตอื่นได้ผ่าน `SINWA_PORT` ข้อมูลที่เลือกบันทึกจะอยู่ในเบราว์เซอร์แยกตามพอร์ตและโปรไฟล์

## ใช้งาน

- **พิมพ์ด้วยเสียง** กดปุ่มไมค์หรือ Alt+Shift+D เพื่อเริ่มและหยุด แก้ข้อความและกดคัดลอกได้ ตั้งคำศัพท์เฉพาะในหน้าตั้งค่า
- **ประชุม** เลือก WAV, M4A หรือ MP4 ขนาดไม่เกิน 256 MiB ถอดเสียง แก้ข้อความและชื่อผู้พูด แล้วส่งออก TXT, Markdown หรือ SRT การเล่นต้นฉบับขึ้นกับรูปแบบที่เบราว์เซอร์รองรับ ปุ่มบันทึกเก็บเฉพาะบทถอดเสียง จึงเล่นเสียงย้อนหลังไม่ได้เมื่อเปิดรายการที่บันทึกอีกครั้ง
- **แปลและสรุป** ติดตั้ง Ollama ดาวน์โหลดโมเดลทั่วไปที่รองรับภาษาไทย และใส่ชื่อโมเดลในหน้าตั้งค่า แอปเรียก Ollama ที่ `127.0.0.1:11434` หากต้องการจำกัดให้ Ollama ใช้เฉพาะโมเดลในเครื่อง ให้เริ่ม Ollama โดยตั้ง `OLLAMA_NO_CLOUD=1`
- ไฟล์อัปโหลดและไฟล์แปลงอยู่ในไดเรกทอรีชั่วคราวของงานและถูกล้างเมื่อจบงาน ประวัติในเบราว์เซอร์บันทึกเมื่อกดบันทึกเท่านั้น

## ทดสอบ

```bash
python -m unittest discover -s tests -v
npm install --no-save --no-package-lock playwright
npx playwright install chromium
python tests/smoke.py
```

หากใช้ Chromium ที่ติดตั้งไว้แล้ว ให้ตั้ง `CHROMIUM_PATH` ให้ชี้ไปยัง executable ชุดทดสอบเบราว์เซอร์ใช้ FFmpeg จริงและผลถอดเสียงจำลองเพื่อให้รันได้โดยไม่ต้องดาวน์โหลดโมเดล

ถอดเสียงด้วย [Paxa PoopeyASR by Paxa Labs](https://huggingface.co/paxalabs/paxa-poopeyasr-50m) โค้ด Paxa ใช้ Apache 2.0 และน้ำหนักโมเดลใช้ CC BY-SA 4.0 ดาวน์โหลดโมเดลตามเงื่อนไขของผู้ให้บริการแต่ละราย

## แก้ข้อผิดพลาดสิทธิ์ Hugging Face

1. ลงชื่อเข้าใช้ Hugging Face แล้วกดยอมรับเงื่อนไขบน [หน้า Paxa](https://huggingface.co/paxalabs/paxa-poopeyasr-50m) และ [หน้า pyannote Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) หากต้องการแยกผู้พูด ตรวจว่าหน้าระบุว่าบัญชีของคุณเข้าถึงได้ สิทธิ์ผูกกับบัญชีผู้ใช้แต่ละคน
2. สร้าง token แบบ **Read** ที่ [Access Tokens](https://huggingface.co/settings/tokens) ด้วยบัญชีเดียวกัน หากใช้ **Fine-grained** ให้เปิดสิทธิ์ **Read access to contents of all public gated repos you can access** จากนั้นรัน `hf auth login` ใน virtual environment และวาง token ที่ prompt ของเทอร์มินัล
3. รัน `hf auth whoami` เพื่อยืนยันบัญชี แล้วรัน `python -m sinwa.models --meetings` เพื่อตรวจสิทธิ์ทั้งสองโมเดล ตัด `--meetings` ออกหากใช้เฉพาะ Paxa คำสั่งตรวจสิทธิ์ผ่านข้อมูลกำกับของไฟล์ config โดยไม่ดาวน์โหลด weights
4. หากยังได้ 401/403 ให้ตรวจว่ามีตัวแปร `HF_TOKEN` เก่าหรือไม่ เพราะมีลำดับก่อน token ที่บันทึกจาก CLI หากไม่ได้ตั้งใจใช้ตัวแปรนี้ ให้ลบด้วย `Remove-Item Env:HF_TOKEN` ใน PowerShell หรือ `unset HF_TOKEN` ใน Bash แล้วตรวจอีกครั้ง เปิดแอปจาก environment เดียวกันและลองไฟล์สั้นเพื่อดาวน์โหลด weights และยืนยันการถอดจริง

สำหรับ Cloud ที่เขียนใน home directory ไม่ได้ ให้ตั้ง `HF_HOME` และ `PYTHAINLP_DATA` เป็นไดเรกทอรีที่เขียนได้ภายนอกรีโปก่อนเริ่มแอป ใช้ค่า `HF_HOME` เดียวกับตอนล็อกอิน ส่วน Hugging Face CLI รุ่นที่มี **Log in with your browser** รองรับการยืนยันผ่านเบราว์เซอร์โดยใช้ device code

## วัดความแม่นยำและเวลาถอดเสียง

เตรียมไฟล์ WAV แบบ PCM mono 16 kHz และ JSON ที่เก็บ `file` เทียบกับตำแหน่งของ JSON พร้อมคำถอดอ้างอิง `reference` แต่ละรายการกำหนด `boost` และ `separate` เพิ่มได้ หากแยกผู้พูด ระบุ `expected_speakers` ไว้เพื่อเทียบจำนวนป้ายที่พบ

```json
[{"id":"thai-example","file":"thai.wav","reference":"วันนี้เราทดสอบการถอดเสียง"}]
```

```bash
python -m sinwa.benchmark cases.json --output report.json
```

รายงานแสดง CER เวลาโหลดโมเดล เวลาประมวลผลต่อคลิป และอัตราส่วนเวลาประมวลผลต่อความยาวเสียง เลือกเก็บรายงานในเครื่องเพราะมีข้อความอ้างอิงและผลถอดเสียง
