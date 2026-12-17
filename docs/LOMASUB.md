# Lomasub-open Q4 · Sinwa Dtype 0.1.22 Preview

[ภาษาไทย](#thai) · [Model page](https://lomasub.ai/open) · [Model card and license](https://huggingface.co/lomasub/lomasub-open/tree/a72b343410d960b3cc9698b517345ccd0eefc13c)

Transcribe **Thai files and meeting recordings** on CPU, offline after setup. Choose Windows x64 or Apple Silicon with Python 3.12. The optional model weighs 102,627,514 bytes (about 103 MB) plus runtime packages. Paxa remains the default, including for the microphone shortcut and live captions. Summaries use the separately selected text model. Speaker labels come from the existing speaker pipeline. Time links jump to **audio segments**, not individual words.

Sinwa breaks up long audio into windows of up to 20 seconds. In meetings, a speaker change also starts a new window. Pauses within one speaker’s turn do not require separate model calls.

1. Open **Settings → Speech recognition → File transcription engine** and select **Lomasub-open · Thai Q4**. Expand the installation instructions. Use the command generated for your paths. On Windows, install Python 3.12 x64 with the Python launcher first. On Mac use the app environment shown. The command installs the prebuilt `pywhispercpp==1.5.1` wheel and dependencies into the add-on's `packages` folder.
2. Save [ggml-lomasub-open-q4_0.bin](https://huggingface.co/lomasub/lomasub-open/resolve/a72b343410d960b3cc9698b517345ccd0eefc13c/ggml-lomasub-open-q4_0.bin) in the displayed `lomasub/model` directory. Keep the filename unchanged. Wait for the download to finish.
3. Click **Check model files**, select a short Thai audio sample and click **Test transcription**. Review the result, then select **Use for file transcription**. Check the active engine label. Import a recording or start a new meeting. Choose **1 speaker** only for a solo recording.
4. To revert, select Paxa and apply. To reclaim space, quit Sinwa and remove only the optional `lomasub` folder you created. Other models and notes can stay in place.

![Lomasub selected in Speech recognition](../site/assets/lomasub-en.webp)

**Troubleshooting** — Sinwa checks the model against SHA-256 `1f49ca324ccb0cd37fbcee1d3a14f84e77c66bcea3199165d8bf8d8e8a95a4dc`. A partial download, HTML page or different quantization fails verification. Check the path and download again. If the runtime fails to load, check the wheel matches your CPU and Python version. File checks alone do not run inference. Use a short test before a meeting. Intel Macs can continue with Paxa.

<a id="thai"></a>
## ตั้งค่าโมเดลภาษาไทย

ใช้กับไฟล์เสียง วิดีโอ และเสียงประชุมบน Windows x64 หรือ Mac ชิป Apple Silicon เมื่อติดตั้งเสร็จแล้วถอดเสียงบน CPU แบบออฟไลน์ได้ เวลาที่แสดงเป็นช่วงเสียง การแยกผู้พูดและการสรุปใช้โมเดลแยกกัน ปุ่มลัดไมค์และคำบรรยายสดยังใช้ Paxa

แอปแบ่งเสียงเป็นช่วงละไม่เกิน 20 วินาที และแยกช่วงเมื่อเปลี่ยนผู้พูด เพื่อลดการประมวลผลซ้ำตอนหยุดพูด

1. เปิด **ตั้งค่า → การถอดเสียง** เลือก **Lomasub-open · Thai Q4** ขยายวิธีติดตั้งแล้วรันคำสั่งที่แอปแสดงใน PowerShell หรือ Terminal บน Windows ต้องติดตั้ง Python 3.12 x64 พร้อมตัวเรียก py ก่อน
2. กดลิงก์ไฟล์โมเดล บันทึก `ggml-lomasub-open-q4_0.bin` ขนาดประมาณ 103 MB ลงในโฟลเดอร์ `lomasub/model` ตามตำแหน่งที่แอปแสดง ห้ามเปลี่ยนชื่อไฟล์
3. กด **ตรวจไฟล์โมเดล** แล้วเลือกคลิปภาษาไทยสั้น ๆ กด **ทดสอบถอดเสียง** ตรวจผลก่อนกด **ใช้ถอดเสียงไฟล์** ตรวจชื่อโมเดลที่ใช้อยู่ แล้วนำเข้าไฟล์หรือบันทึกประชุมใหม่ ถ้าพูดคนเดียวให้เลือกผู้พูด 1 คน
4. ถ้าตรวจ SHA-256 ไม่ผ่าน ให้ตรวจตำแหน่งและดาวน์โหลดไฟล์ Q4 ใหม่ หากต้องการคืนพื้นที่ ให้เลือก Paxa กดยืนยัน ปิดแอป แล้วลบเฉพาะโฟลเดอร์ส่วนเสริม `lomasub`

![หน้าตั้งค่าเมื่อเลือก Lomasub-open](../site/assets/lomasub-th.webp)
