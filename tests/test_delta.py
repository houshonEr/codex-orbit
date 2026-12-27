"""A delta must reconstruct the authorized board including ordering and removals."""

import gzip
import json
import random
import unittest

from server.board import Snapshot
from server.media import key


def card(n):
    return {"id": key("id", str(n)), "title": f"任务 {n}", "rev": key("revision", str(n)), "updated": n}


def snapshot(items, view="sample", **extra):
    return Snapshot(
        {"tasks": items, "view": view, "projects": [], "threads": 1, "mode": "sqlite", **extra}, {}, {}, {}
    )


def apply(before: dict, change: dict) -> dict:
    rows = []
    for piece in change["pieces"]:
        if isinstance(piece, list):
            n, count = piece
            rows.extend(before["tasks"][n : n + count])
        else:
            rows.append(piece)
    return {**change["fields"], "tasks": rows}


class DeltaTests(unittest.TestCase):
    def test_one_change_scales_with_the_change(self):
        items = [card(i) for i in range(1500)]
        original = snapshot(items)
        updated = snapshot([*items[:4], card(5000), *items[5:]])
        updated.compare_to(original)
        patch = updated.patch
        self.assertIsNotNone(patch)
        self.assertEqual(gzip.decompress(patch.zipped), patch.encoded)
        self.assertLess(len(patch.zipped), len(updated.zipped) // 50)
        self.assertNotIn(items[4]["id"].encode(), patch.encoded)
        self.assertEqual(json.loads(patch.encoded)["pieces"], [[0, 4], card(5000), [5, 1495]])
        self.assertEqual(apply(original.manifest, json.loads(patch.encoded)), updated.manifest)

    def test_reorder_insert_replace_and_delete(self):
        rng = random.Random(75)
        items = [card(i) for i in range(140)]
        for turn in range(40):
            previous = snapshot(items)
            items = items.copy()
            rng.shuffle(items)
            del items[:3]
            items.append(card(3000 + turn))
            items[2] = {**items[2], "title": f"更新 {turn}"}
            newest = snapshot(items)
            newest.compare_to(previous)
            patch = newest.patch
            self.assertIsNotNone(patch)
            self.assertEqual(patch.base, previous.etag)
            change = json.loads(patch.encoded)
            self.assertEqual(change["size"], len(items))
            self.assertEqual(apply(previous.manifest, change), newest.manifest)

    def test_cross_scope_unavailable_and_full_replacement_never_form_a_patch(self):
        prior = [card(i) for i in range(70)]
        updated = snapshot(prior[1:])
        for other in (
            snapshot(prior, view="different"),
            snapshot(prior, warning="busy"),
            snapshot([card(100 + i) for i in range(70)]),
            snapshot(prior + prior),
            snapshot(prior[1:]),
            None,
        ):
            updated.compare_to(other)
            self.assertIsNone(updated.patch)
