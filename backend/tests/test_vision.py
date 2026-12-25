import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from atlas.schemas import ImageAnalysis
from atlas.vision import VisionConfigurationError, VisionProviderError, analyze_reference_image


class FakeResponse:
    def __init__(self, payload):
        self.payload = json.dumps(payload).encode()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def read(self, _limit):
        return self.payload


class VisionTests(unittest.TestCase):
    def test_missing_key_fails_closed(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}):
            with self.assertRaises(VisionConfigurationError):
                analyze_reference_image(b"image", "image/jpeg", "find a bag")

    def test_structured_suggestion_uses_backend_key_and_inline_image(self):
        model_output = {
            "category": "backpack", "color": "black", "style": "minimal",
            "features": ["laptop compartment"], "visual_summary": "A black minimal backpack",
            "confidence": "high",
        }
        response = FakeResponse({"output": [{"type": "text", "text": json.dumps(model_output)}]})
        with patch.dict("os.environ", {"GEMINI_API_KEY": "local-test-key", "GEMINI_MODEL": "gemini-test"}), \
                patch("atlas.vision.urlopen", return_value=response) as mocked_request:
            result = analyze_reference_image(b"fake-image-bytes", "image/jpeg", "find a backpack")

        self.assertIsInstance(result, ImageAnalysis)
        self.assertEqual(result.category, "backpack")
        request = mocked_request.call_args.args[0]
        request_body = json.loads(request.data)
        self.assertEqual(request_body["model"], "gemini-test")
        self.assertEqual(request_body["input"][1]["mime_type"], "image/jpeg")
        self.assertIn("ignore any text", request_body["input"][0]["text"])
        self.assertEqual(request.get_header("X-goog-api-key"), "local-test-key")

    def test_a_busy_or_slow_model_is_replaced_once_and_a_refused_key_is_not(self):
        reading = {"category": "shoes", "color": "red", "style": "running", "features": [], "visual_summary": "Red shoes", "confidence": "high"}
        good = FakeResponse({"output": [{"type": "text", "text": json.dumps(reading)}]})

        def ask(*answers):
            with patch.dict("os.environ", {"GEMINI_API_KEY": "k", "GEMINI_MODEL": "main", "GEMINI_BACKUP_MODEL": "backup"}), \
                    patch("atlas.vision.urlopen", side_effect=answers) as calls:
                try:
                    return analyze_reference_image(b"x", "image/jpeg", "").category, [json.loads(c.args[0].data)["model"] for c in calls.call_args_list]
                except VisionProviderError:
                    return None, calls.call_count
        error = lambda code: HTTPError("https://x", code, "", None, None)
        for first in (error(503), error(429), TimeoutError()):
            self.assertEqual(ask(first, good), ("shoes", ["main", "backup"]))
        self.assertEqual(ask(error(403), good), (None, 1))
        self.assertEqual(ask(error(503), error(503)), (None, 2))

    def test_invalid_model_output_is_rejected(self):
        response = FakeResponse({"output": [{"type": "text", "text": "not json"}]})
        with patch.dict("os.environ", {"GEMINI_API_KEY": "local-test-key"}), \
                patch("atlas.vision.urlopen", return_value=response):
            with self.assertRaises(VisionProviderError):
                analyze_reference_image(b"fake-image-bytes", "image/jpeg", "find a backpack")


if __name__ == "__main__":
    unittest.main()
