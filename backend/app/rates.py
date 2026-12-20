import re
from datetime import date
from decimal import Decimal
from time import monotonic
from urllib.request import urlopen
from xml.etree import ElementTree as ET

SOURCE = "https://www.bankier.pl/mieszkaniowe/stopy-procentowe/wibor"
_cached = None


def parse(html):
    match = re.search(r'id="rateDate"[^>]+value="([\d-]+)"', html)
    if not match:
        raise ValueError("Brak daty WIBOR")
    day = date.fromisoformat(match[1])
    if not 0 <= (date.today() - day).days <= 7:
        raise ValueError("Nieaktualne notowanie")
    values = {}
    for row in html.split("</tr>"):
        text = " ".join(re.sub("<[^>]+>", " ", row).split())
        match = re.search(r"WIBOR (1M|3M|6M|1R|12M)\s+(\d+,\d+)%", text)
        if match:
            values[match[1].replace("1R", "12M")] = Decimal(match[2].replace(",", "."))
    if len(values) != 4:
        raise ValueError("Niepełna tabela")
    return dict(day=day.isoformat(), values=values, source=SOURCE)


def quotes():
    global _cached
    if not _cached or monotonic() - _cached[0] > 900:
        with urlopen(SOURCE, timeout=8) as response:
            _cached = monotonic(), parse(response.read().decode("utf8"))
    return _cached[1]


NBP_SOURCE = "https://static.nbp.pl/dane/stopy/stopy_procentowe.xml"
_nbp_cached = None


def parse_nbp(xml):
    try:
        row = ET.fromstring(xml).find("./tabela[@id='stoproc']/pozycja[@id='ref']")
    except ET.ParseError as exc:
        raise ValueError("Niepoprawna tabela NBP") from exc
    if row is None:
        raise ValueError("Brak stopy referencyjnej NBP")
    day = date.fromisoformat(row.attrib["obowiazuje_od"])
    raw = row.attrib["oprocentowanie"].replace(",", ".")
    if day > date.today() or not re.fullmatch(r"[0-9]{1,3}(?:\.[0-9]+)?", raw):
        raise ValueError("Nieprawidłowa stopa referencyjna NBP")
    return dict(day=day.isoformat(), values={"NBP": Decimal(raw)}, source=NBP_SOURCE)


def nbp_quote():
    global _nbp_cached
    if not _nbp_cached or monotonic() - _nbp_cached[0] > 900:
        with urlopen(NBP_SOURCE, timeout=8) as response:
            _nbp_cached = monotonic(), parse_nbp(response.read(256000))
    return _nbp_cached[1]
