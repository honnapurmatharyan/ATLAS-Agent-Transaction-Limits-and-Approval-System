import json
import unittest
from unittest.mock import patch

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

    def test_invalid_model_output_is_rejected(self):
        response = FakeResponse({"output": [{"type": "text", "text": "not json"}]})
        with patch.dict("os.environ", {"GEMINI_API_KEY": "local-test-key"}), \
                patch("atlas.vision.urlopen", return_value=response):
            with self.assertRaises(VisionProviderError):
                analyze_reference_image(b"fake-image-bytes", "image/jpeg", "find a backpack")


if __name__ == "__main__":
    unittest.main()
