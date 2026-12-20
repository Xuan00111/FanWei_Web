import json
import unittest
from unittest.mock import patch

from app.platform.integrations import write_report


class ReportTest(unittest.TestCase):
    def setUp(self):
        settings = patch("app.platform.integrations.settings").start()
        settings.ai_reference = ""
        self.post = patch("app.platform.integrations.httpx.post").start()
        self.addCleanup(patch.stopall)
        self.score = {"overall": 4, "subject": "虚构姓名", "dimensions": {
            "沟通": {"other": 4, "self": 5, "groups": {"peer": 3}},
            "协作": {"other": None},
        }}

    def respond(self, **changes):
        fields = dict(summary=" 总体 ", strengths="优势", development="复盘", actions="行动")
        fields.update(changes)
        self.post.return_value.json.return_value = {"choices": [{"message": {"content": json.dumps(fields)}}]}
        return write_report(self.score)

    def test_minimal_input(self):
        content, source = self.respond()
        self.assertEqual((source, content.summary, content.feedback), ("ai", "总体", ""))
        payload = self.post.call_args.kwargs["json"]["messages"][1]["content"]
        self.assertEqual(json.loads(payload), {"scores": {"overall": 4, "dimensions": [["沟通", 4]]},
                                               "approved_reference": ""})

    def test_weighted_score_label_and_anonymous_input(self):
        self.score["weights"] = {"up": 30, "self": 25, "peer": 20, "down": 25}
        self.score["dimensions"]["沟通"]["weighted"] = 4.25
        self.score["overall"] = 4.25
        content, _ = self.respond(actions="")
        self.assertIn("加权综合分为 4.25", content.summary)
        messages = self.post.call_args.kwargs["json"]["messages"]
        self.assertEqual(json.loads(messages[1]["content"])["scores"],
                         {"overall": 4.25, "dimensions": [["沟通", 4.25]]})
        self.assertIn("加权结果", messages[0]["content"])

    def test_invalid_response(self):
        for changes in ({"feedback": "未审核"}, {"actions": "  "}, {"summary": 1}):
            content, source = self.respond(**changes)
            self.assertEqual(source, "template_fallback")
            self.assertEqual(content.feedback, "")
            self.assertIn("仅一个维度", content.strengths)

    def test_ties(self):
        self.score["dimensions"]["协作"]["other"] = 4
        self.assertIn("相同", self.respond(actions="")[0].strengths)
        self.score["dimensions"]["规划"] = {"other": 3}
        content, _ = self.respond(actions="")
        self.assertIn("沟通、协作", content.strengths)
        self.assertIn("规划", content.development)

    def test_no_other_scores(self):
        self.score["dimensions"]["沟通"]["other"] = None
        self.score["overall"] = None
        self.assertEqual(write_report(self.score)[1], "template")
        self.post.assert_not_called()
