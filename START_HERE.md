# StomstunnerStudio ko pehli baar kaise start karein

Ye Windows PowerShell ke liye beginner-friendly guide hai. Isme setup ek baar
karna hai; uske baad har din sirf app start karna hai.

## Zaroori cheezein

- Windows par Python 3.11 ya 3.12. Python 3.13+ supported nahi hai.
- Node.js 20+ aur npm, sirf frontend build ke liye.
- Full FFmpeg build jisme `libass` aur `libx264` hon.
- Ollama aur kam-se-kam ek downloaded model.

`uv` install na ho to:

```powershell
winget install --id astral-sh.uv --exact
```

Node.js ke liye [official download](https://nodejs.org/en/download) use karein.
FFmpeg ke liye full Windows build install karein:

```powershell
winget install --id Gyan.FFmpeg --exact --version 9.1
```

Ollama ko [official Windows download](https://ollama.com/download/windows) se
install karein. Naya terminal kholne ke baad `uv --version`, `node --version`,
`ffmpeg -version`, `ffprobe -version` aur `ollama --version` se check kar sakte
hain.

## 1. Project folder kholen

Naya PowerShell terminal kholen:

```powershell
Set-Location "$env:USERPROFILE\Desktop\StomstunnerStudio\stomstunnerstudio"
```

Agar project kisi aur folder mein hai, command mein us folder ka path use karein.

## 2. Python environment aur backend setup karein

Python 3.11/3.12 project ke liye supported hai. Agar `.venv` pehle se bana hua
hai, use delete ya dobara create na karein. Naye setup mein:

```powershell
uv python install 3.11
uv venv --python 3.11
```

Ab environment activate karke project dependencies install karein:

```powershell
.\.venv\Scripts\Activate.ps1
uv pip install -e ".[dev]"
```

Windows par ye install virtual environment ke saath ek recent MSVC runtime bhi
rakhta hai. Isse native Whisper/CTranslate2 libraries purane system DLL par
depend nahi karti.

PowerShell activation par execution-policy error aaye to isi terminal mein:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

## 3. Frontend build karein

Ye step pehli baar aur frontend code badalne ke baad chahiye:

```powershell
Set-Location frontend
npm install
npm run build
Set-Location ..
```

Build backend ke saath serve hone wali UI tayyar karta hai.

## 4. Ollama check karein

Ollama pehle se chal raha ho to `ollama serve` dobara na chalayein. Model list
check karein:

```powershell
ollama list
```

Agar koi model listed na ho, ek model download karein, jaise:

```powershell
ollama pull qwen2.5:7b
```

Agar Ollama server start nahi hai, **alag PowerShell terminal** mein ye command
chalayein aur terminal khula rakhein:

```powershell
ollama serve
```

`ollama serve` foreground mein chalta rehta hai. Iske baad ke app commands usi
terminal mein nahi chalenge; woh pehle terminal mein chalayein.

## 5. System check aur app start karein

Project folder mein, activated Python environment ke saath:

```powershell
stomstunnerstudio doctor
stomstunnerstudio serve --host 127.0.0.1 --port 8000 --no-open
```

Server terminal khula rehne dein. Browser mein ye address kholen:

```text
http://127.0.0.1:8000
```

Server band karne ke liye server wale terminal mein `Ctrl+C` dabayein.

`doctor` mein CPU encoding ya NVENC ki warning aaye to app CPU par kaam kar
sakta hai; export dheema ho sakta hai. Python, FFmpeg ya required filters ki
error aaye to pehle us error ko fix karein.

## 6. Ollama ko app mein select karein

Ollama server chalna aur app ka Ollama provider use karna alag settings hain:

1. App mein **Settings** kholen.
2. Provider ke roop mein **Ollama** select karein.
3. Model mein `ollama list` se dikhne wala model naam daalein, jaise
   `qwen2.5:7b`.
4. Base URL `http://localhost:11434` rakhein aur save karein.

API-key provider tabhi select karein jab aap us provider ko istemal karna chahte
hon.

## 7. Apna pehla video process karein

1. App mein video file upload karein. Pehle chhoti speech wali file se test karna
   aasaan rahega.
2. YouTube link daal kar **Generate AI clips** chunein. Apna range khud set karna
   ho to link ke paas **Manual edit** chunein; video download aur AI clipping
   normal tarah se chalti rahegi.
3. Job progress page par active stage aur progress dekhein.
4. Manual edit mein transcript ready hote hi editor khulta hai. Apna spoken
   time range select karein; transcript captions ke saath clip edit/export karein.
   Auto highlights baad mein bhi isi job ke clip queue mein aa jayenge.
5. Complete hone par clips review karein aur export karein.

Sirf 55% dekh kar stage ka pata nahi chalta—progress page par stage ka naam
dekhein. **Reframe** mein CPU par face/shot analysis ko samay lag sakta hai.
Agar job **Highlights** par fail ho aur "No clips were found" dikhaye, to
**Create clip manually** chunein, transcript wale time range ko daalein, aur
editor mein apna clip trim/export karein. Automatic highlights dobara try karne
ke liye **Retry** bhi available rahega.

## Roz app start karna

Naye PowerShell terminal mein:

```powershell
Set-Location "$env:USERPROFILE\Desktop\StomstunnerStudio\stomstunnerstudio"
.\.venv\Scripts\Activate.ps1
stomstunnerstudio serve --host 127.0.0.1 --port 8000 --no-open
```

Agar Ollama background mein nahi chal raha, to use doosre terminal mein
`ollama serve` se start karein. App ko sirf apne computer par chalane ke liye
`127.0.0.1` hi rakhein; `0.0.0.0` use na karein.

## Aam errors

### `stomstunnerstudio` command nahi milta

Pehle project environment activate karein. Zaroorat ho to:

```powershell
uv pip install -e ".[dev]"
```

### Ollama connect nahi hota

`ollama list` chalayein, server ko alag terminal mein start karein, aur app mein
Base URL `http://localhost:11434` verify karein. App settings mein Ollama
provider bhi selected hona chahiye.

### Browser console mein `127.0.0.1:5500/.../ws` error

Ye VS Code Live Server ka reload client hai, StomstunnerStudio ka nahi. Live Server ka
**Go Live** session band karein aur app ko `http://127.0.0.1:8000` par kholen.

### Browser mein UI nahi dikhti

Project folder ke `frontend` directory se build dobara karein:

```powershell
Set-Location frontend
npm run build
Set-Location ..
```

Phir server restart karke `http://127.0.0.1:8000` kholen.
![alt text](image.png)