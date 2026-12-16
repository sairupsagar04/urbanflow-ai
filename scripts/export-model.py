#!/usr/bin/env python3
"""Re-export YOLO11n to ONNX from the official Ultralytics checkpoint.

The committed public/models/yolo11n.onnx came from the
unileon-robotics/YOLO11-ONNX export (SHA-256 in UPGRADE_NOTES.md).
Run this to reproduce an equivalent file yourself:

    pip install ultralytics onnx
    python scripts/export-model.py

Licence: Ultralytics YOLO11 weights are AGPL-3.0. Commercial use
requires an Ultralytics enterprise licence.
"""
import shutil
from pathlib import Path

from ultralytics import YOLO

OUT = Path(__file__).resolve().parent.parent / "public" / "models" / "yolo11n.onnx"

def main() -> None:
    model = YOLO("yolo11n.pt")  # downloads official checkpoint on first run
    exported = model.export(format="onnx", imgsz=640, opset=12, dynamic=True)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(exported, OUT)
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")

if __name__ == "__main__":
    main()
