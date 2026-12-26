"""Gives the app its English words as a list, like every other language. The catalog leaves them out, because the key is the English sentence. Without the list an
app that iOS started in German could not turn to English when somebody picks it: a word that is missing comes back in German. Runs in every build (project.yml)."""
import plistlib, sys
from pathlib import Path

resources = Path(sys.argv[1])
read = lambda path: plistlib.loads(path.read_bytes()) if path.exists() else {}
english = resources / "en.lproj/Localizable.strings"
# What differs by number has a list of its own.
plural = read(resources / "en.lproj/Localizable.stringsdict")
words = {key: key for key in read(resources / "de.lproj/Localizable.strings") if key not in plural} | read(english)
english.write_bytes(plistlib.dumps(words, fmt=plistlib.FMT_BINARY))
