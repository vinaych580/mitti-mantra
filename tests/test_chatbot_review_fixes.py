"""Readiness-review fixes to the chat's money answers (rf-chat package).

- Sell and price replies lead with how old the price is, and never say
  "sell now" / "sell 50% now" on a stale series (> 30 days), in all languages.
- One price source (engine.price_store): the chat, /api/sell-advisor and
  /api/v1/districts/{id}/prices report the same price.
- "what is the MSP?" with no crop asks which crop instead of dumping rows.
- Crop names in Devanagari, Telugu, Kannada and Tamil script are understood.
- "1 lakh" is 1,00,000, not Rs 1.
- Tamil has every reply string Hindi has.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from backend.chatbot import _extract_amounts, _recommend_amounts, answer
from backend.main import app
from engine import price_store
from engine.chatbot_i18n import REPLY, T, detect_lang
from engine.features import get_msp_data
from utils import store

client = TestClient(app)
LANGS = ("en", "hi", "te", "kn", "ta")

SELL_Q = {
    "en": "best time to sell cotton in Medak",
    "hi": "मेडक में कपास बेचने का सही समय",
    "te": "మెదక్‌లో పత్తి అమ్మడానికి సరైన సమయం",
    "kn": "ಮೆದಕ್‌ನಲ್ಲಿ ಹತ್ತಿ ಮಾರಾಟಕ್ಕೆ ಸೂಕ್ತ ಸಮಯ",
    "ta": "மேடக்கில் பருத்தி விற்க சரியான நேரம்",
}
PRICE_Q = {
    "en": "price of cotton in Medak",
    "hi": "मेडक में कपास का भाव",
    "te": "మెదక్‌లో పత్తి ధర",
    "kn": "ಮೆದಕ್‌ನಲ್ಲಿ ಹತ್ತಿ ಬೆಲೆ",
    "ta": "மேடக்கில் பருத்தி விலை",
}
MSP_Q = {
    "hi": "धान का एमएसपी क्या है",
    "te": "వరి MSP ఎంత",
    "kn": "ಭತ್ತ MSP ಎಷ್ಟು",
    "ta": "நெல் MSP என்ன",
}
# Every way the old replies told a farmer to sell today.
SELL_NOW = re.compile(r"sell now|sell 50%|sell gradually|अभी बेचें|ఇప్పుడే అమ్మండి|ಈಗಲೇ ಮಾರಿ|இப்போதே விற்கவும்"
                      r"|आधा अभी|సగం ఇప్పుడు|ಅರ್ಧ ಈಗ|பாதி இப்போது", re.I)


def _stale_prefix(lang: str) -> str:
    return T(lang, "price_stale_lead").split("{")[0]


# --- stale prices lead every price/sell reply, and never "sell now" ----------

@pytest.mark.parametrize("lang", LANGS)
def test_sell_reply_leads_with_stale_warning_and_never_says_sell_now(lang):
    res = answer(SELL_Q[lang])
    assert res["context"]["lang"] == lang
    s = price_store.latest_series("telangana_medak", "cotton")
    assert s["stale"], "fixture assumption: the shipped cotton series is months old"
    reply = res["reply"]
    assert reply.startswith(_stale_prefix(lang)), reply[:120]
    assert s["data_through"] in reply.split("\n")[0]
    assert not SELL_NOW.search(reply), reply


@pytest.mark.parametrize("lang", LANGS)
def test_price_reply_leads_with_stale_warning(lang):
    res = answer(PRICE_Q[lang])
    assert res["context"]["lang"] == lang
    assert res["reply"].startswith(_stale_prefix(lang)), res["reply"][:160]
    assert "Cotton" in res["reply"]


def test_sell_advisor_api_flags_stale_and_does_not_say_sell_now():
    body = client.get("/api/sell-advisor/telangana_medak/cotton").json()
    for k in ("data_through", "data_age_days", "stale", "source", "current_price", "best_month", "advice"):
        assert k in body
    assert body["stale"] is True and body["data_age_days"] > price_store.STALE_AFTER_DAYS
    assert body["action"] == "check_price"
    assert not SELL_NOW.search(body["advice"])


def test_fresh_series_still_gets_a_hold_or_sell_call():
    s = price_store.latest_series("telangana_medak", "cotton")
    soon = datetime.strptime(s["data_through"], "%Y-%m-%d") + timedelta(days=7)
    res = price_store.sell_advice("telangana_medak", "cotton", today=soon)
    assert res["stale"] is False and res["data_age_days"] == 7
    assert res["action"] in {"sell", "hold", "hold_short", "partial_sell"}


def test_stale_threshold_is_thirty_days():
    today = datetime(2026, 11, 30)
    assert price_store.freshness("2026-11-01", today)["stale"] is False
    assert price_store.freshness("2026-10-30", today)["stale"] is True
    assert price_store.freshness(None, today)["stale"] is True


# --- newest first -----------------------------------------------------------

@pytest.mark.parametrize("q", ["price of cotton in Medak", "mandi price of cotton", "prices in Medak"])
def test_price_listing_is_newest_first(q):
    dates = re.findall(r"\((\d{4}-\d{2}-\d{2})\): ₹", answer(q)["reply"])
    assert len(dates) >= 2
    assert dates == sorted(dates, reverse=True)


# --- one price source --------------------------------------------------------

@pytest.mark.skipif(not store.available(), reason="serving store not built")
def test_sell_advisor_chat_and_district_prices_agree():
    rows = client.get("/api/v1/districts/telangana_medak/prices?crop_id=cotton").json()["rows"]
    latest = max(rows, key=lambda r: r["week"])
    sell = client.get("/api/sell-advisor/telangana_medak/cotton").json()
    assert sell["current_price"] == pytest.approx(latest["price_inr_kg"])
    assert sell["data_through"] == latest["week"]
    assert sell["source"] == price_store.SOURCE_WEEKLY
    shown = f"₹{latest['price_inr_kg']:.2f}"
    assert shown in answer("best time to sell cotton in Medak")["reply"]
    assert shown in answer("price of cotton in Medak")["reply"]
    market = client.get("/api/market?region_id=telangana_medak&crop_id=cotton").json()
    assert market["current_mandi_price_inr_per_kg"] == pytest.approx(latest["price_inr_kg"])
    assert market["series_source"] == price_store.SOURCE_WEEKLY and market["stale"] is True
    legacy = client.get("/api/mandi-prices/telangana_medak?crop_id=cotton").json()
    assert legacy[-1]["price_inr_per_kg"] == pytest.approx(latest["price_inr_kg"])
    assert {"region_id", "crop_id", "date", "price_inr_per_kg", "market_name", "source"} <= set(legacy[-1])


def test_monthly_csv_is_the_fallback_and_says_so(monkeypatch):
    monkeypatch.setattr(price_store, "_weekly_rows", lambda region_id, crop_id=None: [])
    s = price_store.latest_series("telangana_medak", "cotton")
    assert s["source"] == price_store.SOURCE_MONTHLY
    assert s["data_through"] == max(r["date"] for r in s["rows"])
    assert T("en", "src_monthly") in answer("price of cotton in Medak")["reply"]


def test_no_price_anywhere_has_no_source():
    s = price_store.latest_series("mp_indore", "tea")
    assert s["source"] is None and s["rows"] == [] and s["stale"] is True


# --- MSP ---------------------------------------------------------------------

@pytest.mark.parametrize("q", ["what is the MSP?", "msp", "/msp"])
def test_msp_without_a_crop_asks_which_crop(q):
    reply = answer(q)["reply"]
    assert reply == T("en", "msp_need_crop")
    assert "json" not in reply and "1998" not in reply


@pytest.mark.parametrize("lang", ["hi", "te", "kn", "ta"])
def test_msp_without_a_crop_asks_in_the_farmers_language(lang):
    q = {"hi": "एमएसपी क्या है", "te": "కనీస మద్దతు ధర ఎంత", "kn": "ಕನಿಷ್ಠ ಬೆಂಬಲ ಬೆಲೆ ಎಷ್ಟು",
         "ta": "குறைந்தபட்ச ஆதரவு விலை என்ன"}[lang]
    assert answer(q)["reply"] == T(lang, "msp_need_crop")


@pytest.mark.parametrize("lang", ["hi", "te", "kn", "ta"])
def test_native_script_crop_names_reach_msp_with_the_latest_season(lang):
    res = answer(MSP_Q[lang])
    assert res["context"]["lang"] == lang
    assert res["context"].get("crop_id") == "rice"
    rows = get_msp_data("rice")
    latest = max(rows, key=lambda r: r["year"])
    assert "2,441" in res["reply"] or f"{int(latest['msp_inr_per_quintal']):,}" in res["reply"]
    assert f"{latest['year']}-{(latest['year'] + 1) % 100:02d}" in res["reply"]


def test_english_msp_shows_latest_season_not_ancient_rows():
    reply = answer("msp of wheat")["reply"]
    latest = max(r["year"] for r in get_msp_data("wheat"))
    assert str(latest) in reply and "1998" not in reply


@pytest.mark.parametrize("q,crop", [
    ("अरहर का एमएसपी", "arhar"), ("కంది MSP", "arhar"), ("ಮೆಕ್ಕೆಜೋಳ MSP", "maize"),
    ("ಜೋಳ MSP", "jowar"), ("மக்காச்சோளம் MSP", "maize"), ("பருத்தி MSP", "cotton"),
])
def test_native_crop_synonyms_map_to_real_crop_ids(q, crop):
    assert answer(q)["context"].get("crop_id") == crop


# --- amounts -----------------------------------------------------------------

@pytest.mark.parametrize("text,budget", [
    ("recommend crops 1 lakh budget 3 acres", 100_000),
    ("recommend crops 1.5 lakh budget", 150_000),
    ("budget 2 lakhs for 4 acres", 200_000),
    ("सिफारिश 1 लाख बजट 3 एकड़", 100_000),
    ("సిఫారసు 1 లక్ష బడ్జెట్", 100_000),
    ("ಶಿಫಾರಸು 1 ಲಕ್ಷ ಬಜೆಟ್", 100_000),
    ("பரிந்துரை 1 லட்சம் பட்ஜெட்", 100_000),
    ("budget 15k on 3 acres", 15_000),
])
def test_lakh_words_parse_to_rupees(text, budget):
    tagged, leftover = _extract_amounts(text)
    assert tagged.get("budget", leftover[0] if leftover else None) == budget


@pytest.mark.parametrize("text,per_acre,area", [
    ("recommend crops 1 lakh budget 3 acres", 33_333, 3),
    ("budget 2 lakhs for 4 acres", 50_000, 4),
    ("सिफारिश 1 लाख बजट 4 एकड़", 25_000, 4),
    ("recommend for 3 acres, 1 lakh per acre", 100_000, 3),
    ("recommend crops 20000 per acre 3 acres", 20_000, 3),
    ("recommend crops 15000 budget 3 acres", 15_000, 3),
])
def test_a_lakh_scale_budget_is_the_farm_total_unless_it_says_per_acre(text, per_acre, area):
    b, a = _recommend_amounts(text, "telangana_medak", "kharif")
    assert (b, a) == (per_acre, area)


def test_chat_recommend_names_the_much_richer_crop_and_withholds_top_pick():
    from backend.chatbot import _richer_alternative
    recs = [{"crop_name": "Rice", "expected_profit": 5_104},
            {"crop_name": "Soybean", "expected_profit": 50_749},
            {"crop_name": "Maize", "expected_profit": 9_000}]
    assert _richer_alternative(recs)["crop_name"] == "Soybean"
    assert _richer_alternative(recs[:1]) is None
    assert _richer_alternative([recs[0], {"crop_name": "X", "expected_profit": 9_000}]) is None
    for lang in ("hi", "te", "kn", "ta"):
        line = T(lang, "recommend_most_profitable", name="Soybean", profit="₹50,749")
        assert "Soybean" in line and "₹50,749" in line


def test_lakh_does_not_steal_the_area():
    tagged, _ = _extract_amounts("1 lakh budget for 3 acres")
    assert tagged["budget"] == 100_000 and tagged["area"] == 3


def test_one_lakh_recommendation_is_not_one_rupee():
    reply = answer("recommend crops for Telangana Medak kharif 1 lakh budget 3 acres")["reply"]
    assert "₹33,333/acre" in reply and "doesn't look right" not in reply


# --- Tamil ---------------------------------------------------------------------

@pytest.mark.parametrize("lang", ["te", "kn", "ta"])
def test_every_language_has_every_hindi_key_with_the_same_placeholders(lang):
    hi = REPLY["hi"]
    assert set(REPLY[lang]) == set(hi)
    ph = lambda v: set(re.findall(r"\{(\w+)\}", v))
    for k, v in hi.items():
        assert ph(REPLY[lang][k]) == ph(v), (lang, k)


def test_english_table_covers_the_new_keys_used_for_every_language():
    for k in REPLY["en"]:
        assert k in REPLY["ta"] and k in REPLY["hi"]


def test_tamil_script_is_detected_and_greeted():
    assert detect_lang("நெல் MSP என்ன") == "ta"
    res = answer("வணக்கம்")
    assert res["reply"] == T("ta", "greeting")


def test_tamil_ui_language_is_used_for_a_bare_number():
    assert answer("15000", {"ui_lang": "ta"})["context"]["lang"] == "ta"
    assert answer("15000", {"ui_lang": "xx"})["context"]["lang"] == "en"


# --- yield ---------------------------------------------------------------------

@pytest.mark.parametrize("q,lang", [("yield of rice in Medak", "en"), ("मेडक में धान की उपज", "hi"),
                                    ("மேடக்கில் நெல் மகசூல்", "ta")])
def test_yield_intent_answers_from_district_history(q, lang):
    res = answer(q)
    assert res["context"]["lang"] == lang
    assert res["reply"].startswith(T(lang, "yield_header", crop="Rice (Paddy)", region="").split("@")[0])
    assert "2022" in res["reply"]
