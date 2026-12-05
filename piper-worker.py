"""Resident Piper synthesiser for the DeepSeek Harness voice plugin.

Loading a Piper voice costs a few hundred milliseconds and starting Python
costs more, so the plugin keeps this process alive and sends one JSON request
per line on stdin. The model therefore loads once per plugin session, and each
utterance afterwards is a plain forward pass.

Protocol, one request per line on stdin:

    {"text": "...", "out": "C:/path/utterance.wav"}

One response per line on stdout:

    {"ok": true,  "ms": 123}
    {"ok": false, "ms": 12, "error": "..."}

The first line printed is `{"ready": true, "load_ms": N}` so the caller knows
when the voice is usable.
"""

import json
import sys
import time
import wave

from piper_tts import PiperVoice


def main() -> int:
    if len(sys.argv) < 3:
        print(json.dumps({"ready": False, "error": "usage: worker.py <model.onnx> <config.json>"}), flush=True)
        return 2

    model_path, config_path = sys.argv[1], sys.argv[2]

    started = time.time()
    try:
        voice = PiperVoice.load(model_path, config_path=config_path)
    except Exception as error:  # noqa: BLE001 - the caller renders any failure
        print(json.dumps({"ready": False, "error": str(error)}), flush=True)
        return 1
    print(json.dumps({"ready": True, "load_ms": int((time.time() - started) * 1000)}), flush=True)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        started = time.time()
        try:
            request = json.loads(line)
            with wave.open(request["out"], "wb") as handle:
                voice.synthesize_wav(request["text"], handle)
            print(json.dumps({"ok": True, "ms": int((time.time() - started) * 1000)}), flush=True)
        except Exception as error:  # noqa: BLE001 - one bad request must not end the session
            print(json.dumps({"ok": False, "ms": int((time.time() - started) * 1000), "error": str(error)}), flush=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
