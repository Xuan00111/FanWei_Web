import unittest
from types import SimpleNamespace
from fastapi import HTTPException
from app.assessment_policy import central, validate_weights, absent_groups, check_pilot, PILOT, ANCHORS

class CentralReleasePolicyTests(unittest.TestCase):
    def test_legacy_mode_unchanged(self):
        self.assertFalse(central(SimpleNamespace(rules={})))
        self.assertTrue(central(SimpleNamespace(rules={'central_release': True})))

    def test_exempt_group_requires_zero_and_total_100(self):
        weights = {'self': 40, 'up': 30, 'peer': 30, 'down': 0}
        validate_weights(weights, ['down'])
        for bad in ({**weights, 'down': 10}, {**weights, 'peer': 20}, {'self': 100}):
            with self.assertRaises(HTTPException):
                validate_weights(bad, ['down'])

    def test_missing_group_derived_from_tasks(self):
        project = SimpleNamespace(rules={'relation_min': {'peer': 3, 'down': 3}})
        tasks = [SimpleNamespace(relation='self'), SimpleNamespace(relation='up'), SimpleNamespace(relation='peer')]
        self.assertEqual(absent_groups(project, tasks), ['down'])

    def test_pilot_bank_rejects_missing_and_wrong_anchor(self):
        items = [{'id': f'C-{n:02d}-{i:02d}', 'dimension': name, 'kind': 'scale',
                  'required': True, 'options': {str(k): label for k, label in enumerate(ANCHORS, 1)}}
                 for n, (name, count) in enumerate(PILOT, 1) for i in range(1, count + 1)]
        self.assertEqual(len(items), 85)
        check_pilot(items)
        with self.assertRaises(HTTPException):
            check_pilot(items[:-1])
        items[0]['options']['1'] = 'INVALID'
        with self.assertRaises(HTTPException):
            check_pilot(items)
