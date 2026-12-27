"""Finder layout. Run through npm run dmg on macOS with dmgbuild installed."""
from pathlib import Path
import json

root = Path.cwd()
version = json.loads((root / 'package.json').read_text())['version']
app = root / 'release' / version / 'PaperPane-darwin-arm64' / 'PaperPane.app'
files = [str(app)]
symlinks = {'Applications': '/Applications'}
icon = str(app / 'Contents/Resources/electron.icns')
background = str(root / 'work/installer/paperpane.png')
format = 'ULMO'
filesystem = 'HFS+'
window_rect = ((150, 180), (624, 386))
icon_locations = {'PaperPane.app': (157, 194), 'Applications': (467, 194)}
icon_size = 108
text_size = 14
show_icon_preview = True
show_sidebar = False
show_status_bar = False
show_pathbar = False
show_toolbar = False
show_tab_view = False
default_view = 'icon-view'
