# Windows x64: run after installing requirements.txt into .venv with CPython 3.12.
# The destination must be an empty sibling of .venv. No network or cleanup steps.
# Example: powershell -NoProfile -File tools\build_runtime.ps1 -OutputName runtime-new
[CmdletBinding()]
param(
    [ValidatePattern('^runtime(?:-[a-zA-Z0-9_-]+)?$')]
    [string] $OutputName = 'runtime',
    [string] $CrtPath
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root '.venv\Scripts\python.exe'
$output = Join-Path $root $OutputName
if (!(Test-Path -LiteralPath $python -PathType Leaf)) {
    throw 'Install requirements.txt into .venv using CPython 3.12 x64 first.'
}
if (!$CrtPath) {
    # App-local DLLs from the x64 redistributable directory of Visual Studio.
    # Use a licensed toolchain and follow its redistribution terms.
    $dirs = @(
        foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
            if ($base) {
                $match = Join-Path $base 'Microsoft Visual Studio\*\*\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT'
                Get-ChildItem -Path $match -Directory -ErrorAction SilentlyContinue
            }
        }
    )
    if (!$dirs) { throw 'Supply -CrtPath to the x64 Microsoft.VC*.CRT redistributable directory.' }
    $CrtPath = ($dirs | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
$CrtPath = (Resolve-Path -LiteralPath $CrtPath).Path

# Read wheel RECORDs rather than copying the entire environment, which may
# contain build tools, unrelated packages, absolute launchers and cached code.
@'
import shutil
import sys
from importlib import metadata
from pathlib import Path
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

target = Path(sys.argv[1])
crt = Path(sys.argv[2])
base = Path(sys.base_prefix)
packages = Path(sys.prefix) / "Lib/site-packages"
if sys.platform != "win32" or sys.maxsize < 2**32 or sys.version_info[:2] != (3, 12):
    sys.exit("Requires CPython 3.12 x64 on Windows.")
if target.is_symlink() or target.is_junction() or (target.exists() and any(target.iterdir())):
    sys.exit("Use an empty destination, e.g. -OutputName runtime-new.")

pins = (target.parent / "requirements.txt").read_text(encoding="utf-8-sig").splitlines()
deps = {}
for line in pins:
    if not line.strip() or line.lstrip().startswith("#"):
        continue
    req = Requirement(line)
    dist = metadata.distribution(req.name)
    if dist.version not in req.specifier:
        sys.exit(f"Expected {req}, found {dist.version}")
    deps[canonicalize_name(req.name)] = dist

needed = {}
queue = "numpy pillow opencv-python-headless onnxruntime fastapi uvicorn python-multipart".split()
while queue:
    name = canonicalize_name(queue.pop())
    if name in needed:
        continue
    dist = needed[name] = deps[name]
    for r in map(Requirement, dist.requires or ()):
        if not r.marker or r.marker.evaluate():
            if deps[canonicalize_name(r.name)].version not in r.specifier:
                sys.exit(f"{name}: dependency mismatch: {r}")
            queue.append(r.name)

def copy(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)

for name in ["python.exe", "pythonw.exe", "python312.dll", "python3.dll", "LICENSE.txt"]:
    copy(base / name, target / name)
for name in ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "msvcp140_1.dll"]:
    copy(crt / name, target / name)
for src in (base / "DLLs").iterdir():
    if src.suffix not in {".pyd", ".dll"} or src.name.startswith(("_test", "_ctypes_test", "_tk", "tcl", "tk8")):
        continue
    copy(src, target / "DLLs" / src.name)

skip = {"test", "tests", "site-packages", "venv", "ensurepip", "idlelib", "tkinter",
        "turtledemo", "turtle.py", "lib2to3", "__phello__", "__pycache__"}
for src in (base / "Lib").rglob("*"):
    part = src.relative_to(base)
    if src.is_file() and src.suffix not in {".pyc", ".pyo"} and skip.isdisjoint(part.parts):
        copy(src, target / part)

for dist in needed.values():
    if not dist.files:
        sys.exit(f"No RECORD for {dist.name}")
    for part in dist.files:
        if ".." in part.parts or "__pycache__" in part.parts or part.is_absolute():
            continue
        if part.suffix in {".pyc", ".pyo"}:
            continue
        notice = any(s in part.name.lower() for s in ("license", "notice", "copying"))
        if not notice and not part.parts[0].endswith(".dist-info"):
            if "tests" in part.parts or part.suffix in {".pyi", ".h", ".pxd"}:
                continue
            if part.parts[0] == "onnxruntime" and len(part.parts) > 2 and part.parts[1] != "capi":
                continue  # No conversion, quantization or development tools.
        src = Path(dist.locate_file(part))
        if not src.resolve().is_relative_to(packages.resolve()):
            sys.exit(f"Unexpected package location: {src}")
        copy(src, target / "Lib/site-packages" / part)

# Relative paths also isolate the runtime from PYTHONPATH, registry and user site.
(target / "python312._pth").write_text(".\nDLLs\nLib\nLib/site-packages\n..\n", encoding="ascii")
files = [f for f in target.rglob("*") if f.is_file()]
print("CPython", sys.version.split()[0], "|", len(needed), "packages |", len(files), "files |",
      round(sum(f.stat().st_size for f in files)/2**20, 1), "MiB")
'@ | & $python -I -B - $output $CrtPath
if ($LASTEXITCODE -ne 0) { throw 'Runtime assembly failed.' }

$portable = Join-Path $output 'python.exe'
@'
import sys
from pathlib import Path
from importlib.util import find_spec
import numpy, cv2, PIL.Image, onnxruntime, fastapi, uvicorn, python_multipart
import detector, density, analysis_core
base = Path(sys.executable).parent
assert sys.flags.isolated and sys.prefix == str(base)
assert all(Path(p).is_relative_to(base) or Path(p) == base.parent for p in sys.path)
assert find_spec("pip") is None and find_spec("imageio_ffmpeg") is None
assert detector.ready() and detector.ready("m") and density.ready()
assert detector.detect(numpy.zeros((240, 320, 3), numpy.uint8)) == []
print("Portable imports, isolation and CPU inference OK:", base)
'@ | & $portable -s -B -
if ($LASTEXITCODE -ne 0) { throw 'Runtime smoke test failed.' }
