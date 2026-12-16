"""Exercise both frame paths without tracing a scene or allocating a full image."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import filterlight
import shutter


class FilterDefault(unittest.TestCase):
    def test_no_directory_or_lock_by_default(self):
        with patch.object(os, "open", side_effect=AssertionError), filterlight.filter_directory(None) as fd:
            self.assertIsNone(fd)
            with patch.object(filterlight, "_filter", return_value="frame") as run:
                result = filterlight.filter_exposure(
                    ".", "x.exr", "Main", 0.75, "oidn", 1,
                    guide_detail=True, comparison=False, filter_lock=fd,
                )
        self.assertEqual(result, ("frame", None))
        run.assert_called_once_with(".", "x.exr", "Main", 0.75, "oidn", 1, guide_detail=True)


@unittest.skipUnless(os.name == "posix", "requires local Unix directory locking")
class FilterLock(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.directory = self.root / "gate"
        self.directory.mkdir(mode=0o700)

    def test_open_private_directory_without_following_links(self):
        import fcntl

        with filterlight.filter_directory(self.directory) as fd:
            self.assertFalse(os.get_inheritable(fd))
            self.assertEqual(fcntl.fcntl(fd, fcntl.F_GETFL) & os.O_ACCMODE, os.O_RDONLY)
        with self.assertRaises(OSError):
            os.fstat(fd)
        self.assertEqual(list(self.directory.iterdir()), [])
        alias = self.root / "alias"
        alias.symlink_to(self.directory, target_is_directory=True)
        plain = self.root / "file"
        plain.touch()
        for path in (self.root / "missing", plain, str(alias) + "/", alias / ".." / "gate"):
            with self.subTest(path=path), self.assertRaises(OSError), filterlight.filter_directory(path):
                self.fail("opened an invalid directory")
        with patch.object(os, "geteuid", return_value=-1), self.assertRaises(ValueError):
            with filterlight.filter_directory(self.directory):
                self.fail("accepted a different owner")
        self.directory.chmod(0o750)
        with self.assertRaises(ValueError), filterlight.filter_directory(self.directory):
            self.fail("accepted group access")

    def test_other_process_contends_then_acquires(self):
        probe = """
import fcntl, os, sys
fd = os.open(sys.argv[1], os.O_RDONLY | os.O_DIRECTORY)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(3)
"""
        def status():
            return subprocess.run([sys.executable, "-c", probe, self.directory], timeout=10).returncode

        with filterlight.filter_directory(self.directory) as fd:
            with self.assertRaisesRegex(RuntimeError, "filter failed"):
                with filterlight._filter_slot(fd):
                    self.assertEqual(status(), 3)
                    raise RuntimeError("filter failed")
            self.assertEqual(status(), 0)

    def test_timeout_and_retry(self):
        with filterlight.filter_directory(self.directory) as first, filterlight.filter_directory(
            self.directory
        ) as second:
            with filterlight._filter_slot(first):
                with patch.object(filterlight.time, "monotonic", side_effect=[0, 0, 300]), patch.object(
                    filterlight.time, "sleep"
                ) as pause, self.assertRaisesRegex(TimeoutError, "300s"):
                    with filterlight._filter_slot(second):
                        self.fail("entered a busy slot")
                pause.assert_called_once()
            with filterlight._filter_slot(second, timeout=0):
                pass

    def test_exposure_lock_covers_both_filters_only(self):
        settings = SimpleNamespace(file_format="PNG", color_depth="8", color_mode="RGB", exr_codec="ZIP")
        cycles = SimpleNamespace(denoising_store_passes=False, use_denoising=False)
        layer = SimpleNamespace(name="Main", use=True, cycles=cycles)
        scene = SimpleNamespace(
            name="Scene", render=SimpleNamespace(image_settings=settings, engine="CYCLES"),
            view_layers=[layer], cycles=cycles,
        )
        with filterlight.filter_directory(self.directory) as fd, filterlight.filter_directory(
            self.directory
        ) as probe:
            def free(*args, **kwargs):
                with filterlight._filter_slot(probe, timeout=0):
                    return "Main"

            def check(*args, **kwargs):
                with self.assertRaises(TimeoutError), filterlight._filter_slot(probe, timeout=0):
                    self.fail("filter ran outside the lock")
                return "frame"

            bpy = SimpleNamespace(
                ops=SimpleNamespace(render=SimpleNamespace(render=free)),
                data=SimpleNamespace(images={"Render Result": SimpleNamespace(save_render=free)}),
            )
            options = dict(strength=0.75, oidn="oidn", comparison=True, filter_lock=fd)
            with patch.dict(sys.modules, bpy=bpy), patch.object(shutter, "expose", side_effect=free), patch.object(
                filterlight, "_filter", side_effect=check
            ) as run, patch.object(filterlight, "_save", side_effect=free) as save:
                filterlight.render_filtered(scene, "frame.png", ".", **options)
                shutter.render_exposed(scene, "frame.png", ".", 0, 1, None, **options)
            self.assertEqual(save.call_count, 4)
            self.assertEqual([call.args[3:] for call in run.call_args_list], [(0.75, "oidn", 1), (0.82,)] * 2)


if __name__ == "__main__":
    unittest.main()
