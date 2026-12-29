"""The Xiaomi lights, connected to this PC's sound, music and weather."""

from panel.audio import sound_level
from panel.config import CFG, save_config
from panel.media import NOW
from panel.weather import WEATHER
from yeelight import Lights


LIGHTS = Lights(CFG, sun=WEATHER.get, save=save_config, meter=sound_level, palette=NOW.palette)
