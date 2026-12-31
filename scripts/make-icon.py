"""Gera assets/icon.png (512x512) sem depender de editor de imagem."""
from pathlib import Path

try:
    from PIL import Image, ImageDraw
except ImportError as exc:
    raise SystemExit("Instale Pillow: pip install pillow") from exc

root = Path(__file__).resolve().parents[1]
out = root / "assets" / "icon.png"
img = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((0, 0, 511, 511), radius=96, fill=(23, 37, 84, 255))
# Chama externa e interna (polígonos suaves aproximados).
d.polygon([(256,58),(310,150),(374,230),(374,330),(330,410),(256,446),(182,410),(138,330),(138,240),(200,140),(210,238),(242,272),(242,150)], fill=(245,158,11,255))
d.ellipse((138,218,374,446), fill=(245,158,11,255))
d.polygon([(256,218),(300,286),(318,346),(292,404),(256,420),(220,404),(194,346),(232,270),(242,330),(256,344)], fill=(255,247,237,255))
d.ellipse((194,300,318,420), fill=(255,247,237,255))
img.save(out)
print(out)
ico = root / "assets" / "icon.ico"
img.save(
    ico,
    format="ICO",
    sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
)
print(ico)
