"""Weather (Open-Meteo, no key) and calendar (ICS links)."""

import json
from datetime import datetime, timedelta
from urllib.parse import urlencode

from panel.config import CFG, Cached, log
from panel.net import fetch


# Same request and shape as in tablet/tablet_server.py: the tablet asks by itself while the PC sleeps.
WX_QUERY = {
    "timezone": "auto",
    "forecast_days": 7,
    "forecast_hours": 48,
    "current": "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,wind_direction_10m,"
    "wind_gusts_10m,relative_humidity_2m,pressure_msl,precipitation,uv_index,cloud_cover",
    "hourly": "temperature_2m,weather_code,precipitation_probability,precipitation,is_day,wind_speed_10m",
    "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,"
    "sunrise,sunset,uv_index_max,wind_speed_10m_max",
}


def _weather():
    w = CFG["weather"]
    j = json.loads(
        fetch(
            "https://api.open-meteo.com/v1/forecast?"
            + urlencode({"latitude": w["lat"], "longitude": w["lon"], **WX_QUERY})
        )
    )
    c, d, h = j["current"], j["daily"], j.get("hourly") or {}
    return {
        "hours": [
            {
                "time": h["time"][i],
                "temp": h["temperature_2m"][i],
                "code": h["weather_code"][i],
                "rain": h["precipitation_probability"][i],
                "mm": h["precipitation"][i],
                "day": bool(h["is_day"][i]),
                "wind": h["wind_speed_10m"][i],
            }
            for i in range(len(h.get("time", [])))
        ],
        "sun": [[d["sunrise"][i], d["sunset"][i]] for i in range(len(d["time"]))],
        "name": w.get("name", ""),
        "lat": w["lat"],
        "lon": w["lon"],
        "temp": c["temperature_2m"],
        "feels": c["apparent_temperature"],
        "code": c["weather_code"],
        "day": bool(c["is_day"]),
        "wind": c["wind_speed_10m"],
        "wind_dir": c["wind_direction_10m"],
        "gusts": c["wind_gusts_10m"],
        "humidity": c["relative_humidity_2m"],
        "pressure": c["pressure_msl"],
        "uv": c["uv_index"],
        "clouds": c["cloud_cover"],
        "sunrise": d["sunrise"][0],
        "sunset": d["sunset"][0],
        "days": [
            {
                "date": d["time"][i],
                "code": d["weather_code"][i],
                "max": d["temperature_2m_max"][i],
                "min": d["temperature_2m_min"][i],
                "rain": d["precipitation_probability_max"][i],
                "mm": d["precipitation_sum"][i],
                "uv": d["uv_index_max"][i],
                "wind": d["wind_speed_10m_max"][i],
            }
            for i in range(len(d["time"]))
        ],
    }


WEATHER = Cached(_weather, 900)


def _calendar():
    urls = CFG.get("calendar_ics") or []
    if not urls:
        return {"configured": False, "events": []}
    import icalendar
    import recurring_ical_events

    now = datetime.now().astimezone()
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=7)
    events = []
    for url in urls:
        try:
            cal = icalendar.Calendar.from_ical(fetch(url.replace("webcal://", "https://"), 20))
            for ev in recurring_ical_events.of(cal).between(start, end):
                s, e = ev.get("DTSTART").dt, (ev.get("DTEND") or ev.get("DTSTART")).dt
                all_day = not isinstance(s, datetime)
                if all_day:
                    s = datetime.combine(s, datetime.min.time()).astimezone()
                    e = (
                        datetime.combine(e, datetime.min.time()).astimezone()
                        if not isinstance(e, datetime)
                        else e
                    )
                else:
                    s = s.astimezone() if s.tzinfo else s.astimezone()
                    e = e.astimezone() if isinstance(e, datetime) else s
                if e <= now:
                    continue
                events.append(
                    {
                        "title": str(ev.get("SUMMARY", "(no title)")),
                        "start": s.timestamp(),
                        "end": e.timestamp(),
                        "all_day": all_day,
                    }
                )
        except Exception:
            log.exception("calendar %s failed", url[:40])
    events.sort(key=lambda x: x["start"])
    return {"configured": True, "events": events[:12]}


CALENDAR = Cached(_calendar, 600, {"configured": bool(CFG.get("calendar_ics")), "events": []})
