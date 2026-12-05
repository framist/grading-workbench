"""Rebuild the bundled browser module with Emscripten 4.0.14 and Ninja.
Usage: python build.py <emsdk-directory> <Leptonica-1.86.0-checkout> <scratch-directory>
Run 'emsdk activate 4.0.14' first. The app's ordinary npm build uses the vendored module.
"""
from pathlib import Path
import os
import shutil
import subprocess
import sys

sdk, source, build = (Path(p).resolve() for p in sys.argv[1:])
here = Path(__file__).resolve().parent
output = here.parents[1] / "src" / "vendor" / "leptonica"
output.mkdir(parents=True, exist_ok=True)
em = sdk / "upstream" / "emscripten"
os.environ["EM_CONFIG"] = str(sdk / ".emscripten")
if subprocess.check_output(["git", "-C", source, "rev-parse", "HEAD"], text=True).strip() != "dbb48b0fd0e10e943ecd9bab7439701842894733":
    sys.exit("Expected Leptonica 1.86.0")
def run(*args):
    subprocess.run(list(map(str, args)), check=True)

run("cmake", "-S", source, "-B", build, "-G", "Ninja",
    f"-DCMAKE_TOOLCHAIN_FILE={em}/cmake/Modules/Platform/Emscripten.cmake",
    "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SHARED_LIBS=OFF", "-DBUILD_PROG=OFF",
    "-DCMAKE_C_FLAGS_RELEASE=-Oz -DNDEBUG -DNO_CONSOLE_IO -ffunction-sections -fdata-sections",
    *[f"-DENABLE_{codec}=OFF" for codec in ("GIF","JPEG","OPENJPEG","PNG","TIFF","WEBP","ZLIB")])
run("cmake", "--build", build, "--target", "leptonica", "--parallel", "8")
archive, = build.rglob("libleptonica.a")
run(sys.executable, em / "emcc.py", "-Oz", "--no-entry", here / "normalize.c",
    "-I", source / "src", "-I", build / "src", archive, "-sENVIRONMENT=worker",
    "-sMODULARIZE=1", "-sEXPORT_ES6=1", "-sFILESYSTEM=0", "-sALLOW_MEMORY_GROWTH=1",
    "-sEXPORTED_FUNCTIONS=_malloc,_free,_normalize_rgba", "-sEXPORTED_RUNTIME_METHODS=HEAPU8",
    "-o", output / "leptonica.mjs")
shutil.copyfile(source / "leptonica-license.txt", here.parents[1] / "public/licenses/Leptonica.txt")

