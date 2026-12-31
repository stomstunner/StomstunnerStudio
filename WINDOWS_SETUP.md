# StomstunnerStudio Windows Setup Guide

Ye guide is project ko local Windows computer par run karne ke liye hai.

## Aapke computer ki specifications

- OS: Windows 11
- CPU: Intel Core i5-13500H
- RAM: लगभग 16 GB
- GPU: Intel Iris Xe integrated graphics
- Dedicated NVIDIA GPU: nahi hai
- Python: 3.14 installed
- FFmpeg: installed
- Ollama: installed
- Node.js aur npm: installed

## 1. Project folder mein jaayein

PowerShell kholen aur project folder open karein:

```powershell
cd "$env:USERPROFILE\Desktop\StomstunnerStudio\stomstunnerstudio"
```

## 2. Python 3.11 install aur virtual environment banayein

StomstunnerStudio Python 3.13 ya usse newer version ko support nahi karta. Python 3.11 use karein.

```powershell
uv python install 3.11
uv venv --python 3.11
```

Virtual environment activate karein:

```powershell
.\.venv\Scripts\Activate.ps1
```

PowerShell execution-policy error aaye to temporarily allow karein:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

## 3. StomstunnerStudio dependencies install karein

Virtual environment activate hone ke baad:

```powershell
uv pip install -e ".[dev]"
```

Isse project aur uski required packages install ho jayengi.

## 4. Ollama model download karein

Aapke system mein dedicated GPU nahi hai. Isliye 3B model best lightweight starting option hai.

```powershell
ollama pull llama3.2:3b
```

Ollama server start karein:

```powershell
ollama serve
```

`ollama serve` ko apne alag terminal mein chalayein aur terminal khula rakhein. Agar Ollama pehle se chal raha hai, ise dobara start na karein. Aage ke commands kisi doosre PowerShell terminal mein chalayein.

Larger models jaise `llama3.1:8b` zyada accurate ho sakte hain, lekin CPU-only 16 GB system par slow chalenge.

Ollama test karne ke liye:

```powershell
ollama run llama3.2:3b
```

Test karke Ollama command se exit karein:

```text
/bye
```

## 5. Frontend UI build karein

```powershell
cd frontend
npm install
npm run build
cd ..
```

UI build result backend project ke andar serve kiya jayega.

Development mode ke liye UI aur backend alag-alag terminals mein chal sakte hain:

```powershell
cd frontend
npm run dev
```

Development UI address hota hai:

```text
http://localhost:5173
```

## 6. System configuration check karein

Project folder aur virtual environment mein rehkar:

```powershell
stomstunnerstudio doctor
```

Doctor check karega:

- Python version
- FFmpeg aur ffprobe
- libass support
- Ollama status
- GPU/CUDA availability
- Required project configuration

Doctor ki saari warnings ya errors fix karne ke baad next step chalayein.

## 7. StomstunnerStudio website start karein

```powershell
stomstunnerstudio serve
```

Website normally automatically browser mein khul jati hai:

```text
http://localhost:8000
```

Server band karne ke liye terminal mein `Ctrl+C` press karein.

## 8. Website mein Ollama configure karein

StomstunnerStudio website mein:

1. `Settings` open karein.
2. `Keys` ya provider settings mein jaayein.
3. `Ollama` select karein.
4. Model field mein `llama3.2:3b` daalein.
5. Base URL mein `http://localhost:11434` daalein.
6. Configuration save karein.

Iske baad Ollama provider as local clip selection provider use ho sakta hai.

## Optional: NVIDIA CUDA packages

Agar kisi wajah se NVIDIA GPU detect ho raha ho, to GPU dependencies install ki ja sakti hain:

```powershell
uv pip install -e ".[gpu]"
```

Aapke laptop mein koi dedicated NVIDIA GPU detect nahi hua hai, isliye ye package zaroori nahi hai.

## Optional: Speaker diarization

Jitne logon ki baat ko accurately track karna ho, speaker diarization ke liye:

```powershell
uv pip install -e ".[diarization]"
```

Iske liye additional large packages aur HuggingFace setup chahiye. Aapke current CPU/RAM setup mein optional hai.

## Video upload aur run

Website start hone ke baad:

1. Video file browser se upload karein, ya YouTube link paste karein.
2. Clip style aur aspect ratio select karein.
3. Ollama provider select karein.
4. Clip generation start karein.
5. Generated clips review aur export karein.

Local Ollama ke saath sirf transcript ko AI provider bheja jata hai. Video/audio local machine par process hota hai.

## Expected processing time

Dedicated GPU ke bina:

- 1-hour video transcription: approximately 1-3 hours
- Ollama 3B analysis: approximately 5-15 minutes
- Reframing aur export: approximately 10-30 minutes
- Overall: approximately 1.5-4 hours

Ye estimates depend karti hain video quality, chosen transcription model aur system load par.

## Quick start

Ollama ko alag terminal mein start karein, agar woh pehle se run nahi ho raha. Us terminal ko khula rakhein; neeche ke commands doosre terminal mein chalayein.

Poora setup aik baar ke liye:

```powershell
cd "$env:USERPROFILE\Desktop\StomstunnerStudio\stomstunnerstudio"

uv python install 3.11
uv venv --python 3.11
.\.venv\Scripts\Activate.ps1

uv pip install -e ".[dev]"

cd frontend
npm install
npm run build
cd ..

ollama pull llama3.2:3b

stomstunnerstudio doctor
stomstunnerstudio serve
```

Daily normal run ke liye virtual environment activate karna hoga:

```powershell
cd "$env:USERPROFILE\Desktop\StomstunnerStudio\stomstunnerstudio"
.\.venv\Scripts\Activate.ps1
stomstunnerstudio serve
```

Agar Ollama service run nahi ho rahi, to `ollama serve` ko alag terminal mein chalakar khula rakhein.

## Common troubleshooting

### `stomstunnerstudio` command not found

Virtual environment activate karein:

```powershell
.\.venv\Scripts\Activate.ps1
uv pip install -e ".[dev]"
```

### Ollama connection nahi ho raha

Ek terminal mein Ollama server start karein:

```powershell
ollama serve
```

Dusre terminal mein model available check karein:

```powershell
ollama list
```

Base URL verify karein:

```text
http://localhost:11434
```

### Python 3.13 ya 3.14 error

Virtual environment dobara 3.11 se banayein:

```powershell
Remove-Item -Recurse -Force .venv
uv venv --python 3.11
.\.venv\Scripts\Activate.ps1
uv pip install -e ".[dev]"
```

### Frontend nahi dikh raha

Frontend build dobara karein:

```powershell
cd frontend
npm install
npm run build
cd ..
stomstunnerstudio serve
```
