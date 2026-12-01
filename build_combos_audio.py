#!/usr/bin/env python3
"""Generate Bengali meanings and bilingual (Arabic + Bengali) offline MP3s for all combinations."""

import asyncio
import hashlib
import json
import os
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
import edge_tts

BASE_DIR = "/Users/kamrul/Areas/Learn Quranic Word"
AUDIO_DIR = os.path.join(BASE_DIR, "audio")
WORDS_JS = os.path.join(BASE_DIR, "words_data.js")
BN_VOICE = "bn-BD-PradeepNeural"

os.makedirs(AUDIO_DIR, exist_ok=True)


def strip_tashkeel(s):
    s = re.sub(r"[\u064B-\u065F\u0670\u06D6-\u06ED]", "", s)
    s = re.sub(r"[أإآ]", "ا", s)
    return s.strip()


# Exact Bengali overrides for common/irregular combinations
EXACT_BN = {
    "لِلّٰهِ": "আল্লাহর জন্য বা আল্লাহর উদ্দেশ্যে",
    "وَلِلّٰهِ": "এবং আল্লাহর জন্য",
    "فَلِلّٰهِ": "অতঃপর আল্লাহর জন্য",
    "بِاللّٰهِ": "আল্লাহর প্রতি বা আল্লাহর নামে",
    "وَاللّٰهِ": "এবং আল্লাহর শপথ",
    "تَاللّٰهِ": "আল্লাহর শপথ",
    "فَاللّٰهُ": "অতঃপর আল্লাহ",
    "آللّٰهُ": "কি আল্লাহ?",
    "أَبِاللّٰهِ": "কি আল্লাহর প্রতি?",
    "بِسْمِ": "নামে",
    "بِاسْمِ": "নামে",
    "اِسْمُهُ": "তাঁর নাম",
    "أَسْمَاء": "নামসমূহ",
    "وَهُوَ": "এবং তিনি / এবং সে",
    "فَهُوَ": "অতঃপর তিনি / সে",
    "لَهُوَ": "অবশ্যই তিনি / সে",
    "وَهُمْ": "এবং তারা",
    "فَهُمْ": "অতঃপর তারা",
    "لَهُمْ": "তাদের জন্য",
    "أَهُمْ": "কি তারা?",
    "أَفَهُمْ": "তবে কি তারা?",
    "وَأَنْتَ": "এবং তুমি / আপনি",
    "فَأَنْتَ": "অতঃপর তুমি",
    "وَأَنَا": "এবং আমি",
    "فَأَنَا": "অতঃপর আমি",
    "وَأَنْتُمْ": "এবং তোমরা",
    "فَأَنْتُمْ": "অতঃপর তোমরা",
    "وَنَحْنُ": "এবং আমরা",
    "لَنَحْنُ": "অবশ্যই আমরা",
    "وَمَنْ": "এবং যে / আর কে",
    "فَمَنْ": "অতঃপর যে / কে",
    "لِمَنْ": "যার জন্য / কার জন্য",
    "مِمَّنْ": "তার চেয়ে বা তার মধ্য থেকে যে",
    "بِمَنْ": "তার দ্বারা যে",
    "كَمَنْ": "তার মতো যে",
    "إِنَّا": "নিশ্চয়ই আমরা",
    "إِنَّنَا": "নিশ্চয়ই আমরা",
    "إِنَّهُ": "নিশ্চয়ই তিনি / সে",
    "إِنَّهُمْ": "নিশ্চয়ই তারা",
    "إِنَّكَ": "নিশ্চয়ই তুমি / আপনি",
    "إِنِّي": "নিশ্চয়ই আমি",
    "إِنَّكُمْ": "নিশ্চয়ই তোমরা",
    "إِنَّهَا": "নিশ্চয়ই তা",
    "وَإِنَّ": "এবং নিশ্চয়ই",
    "فَإِنَّ": "অতঃপর নিশ্চয়ই",
    "لَهُ": "তাঁর জন্য",
    "وَلَهُ": "এবং তাঁর জন্য",
    "فَلَهُ": "অতঃপর তাঁর জন্য",
    "لَكَ": "তোমার জন্য",
    "لِي": "আমার জন্য",
    "لَكُمْ": "তোমাদের জন্য",
    "لَنَا": "আমাদের জন্য",
    "مِنْهُ": "তাঁর বা তা থেকে",
    "مِنْهُمْ": "তাদের মধ্য থেকে",
    "مِنْكَ": "তোমার থেকে",
    "مِنِّي": "আমার থেকে",
    "مِنْكُمْ": "তোমাদের মধ্য থেকে",
    "مِنَّا": "আমাদের থেকে",
    "مِنْهَا": "তা থেকে",
    "فِيْهِ": "তাতে বা এর মধ্যে",
    "وَفِيْهِ": "এবং তাতে",
    "فِيْهِمْ": "তাদের মধ্যে",
    "فِيْكُمْ": "তোমাদের মধ্যে",
    "فِيْنَا": "আমাদের মধ্যে",
    "فِيْهَا": "তার মধ্যে",
    "فِيْمَا": "যে বিষয়ে",
    "عَلَيْهِ": "তাঁর উপর",
    "وَعَلَيْهِ": "এবং তাঁর উপর",
    "عَلَيْكَ": "আপনার বা তোমার উপর",
    "عَلَيَّ": "আমার উপর",
    "عَلَيْكُمْ": "তোমাদের উপর",
    "عَلَيْنَا": "আমাদের উপর",
    "عَلَيْهَا": "তার উপর",
    "إِلَيْهِ": "তাঁর দিকে",
    "وَإِلَيْهِ": "এবং তাঁর দিকে",
    "إِلَيْهِمْ": "তাদের দিকে",
    "إِلَيْكَ": "আপনার বা তোমার দিকে",
    "إِلَيَّ": "আমার দিকে",
    "إِلَيْكُمْ": "তোমাদের দিকে",
    "إِلَيْنَا": "আমাদের দিকে",
    "إِلَيْهَا": "তার দিকে",
    "بِهِ": "তাঁর বা এর দ্বারা",
    "وَبِهِ": "এবং এর দ্বারা",
    "بِهِمْ": "তাদের সাথে বা দ্বারা",
    "بِكَ": "তোমার সাথে বা দ্বারা",
    "بِي": "আমার সাথে বা দ্বারা",
    "بِكُمْ": "তোমাদের সাথে বা দ্বারা",
    "بِنَا": "আমাদের সাথে বা দ্বারা",
    "بِهَا": "তা দ্বারা",
    "عَنْهُ": "তাঁর থেকে বা সম্পর্কে",
    "عَنْهُمْ": "তাদের থেকে বা প্রতি",
    "عَنْكَ": "তোমার থেকে",
    "عَنِّي": "আমার থেকে",
    "عَنْكُمْ": "তোমাদের থেকে",
    "عَنَّا": "আমাদের থেকে",
    "عَنْهَا": "তা থেকে",
    "مَعَهُ": "তাঁর সাথে",
    "مَعَهُمْ": "তাদের সাথে",
    "مَعَكَ": "তোমার সাথে",
    "مَعِي": "আমার সাথে",
    "مَعَكُمْ": "তোমাদের সাথে",
    "مَعَنَا": "আমাদের সাথে",
    "مَعَهَا": "তার সাথে",
    "عِنْدَهُ": "তাঁর কাছে",
    "عِنْدَهُمْ": "তাদের কাছে",
    "عِنْدَكَ": "তোমার কাছে",
    "عِنْدِي": "আমার কাছে",
    "عِنْدَكُمْ": "তোমাদের কাছে",
    "عِنْدَنَا": "আমাদের কাছে",
    "عِنْدَهَا": "তার কাছে",
    "رَبُّهُ": "তাঁর রব",
    "رَبُّهُمْ": "তাদের রব",
    "رَبُّكَ": "তোমার বা আপনার রব",
    "رَبُّكُمْ": "তোমাদের রব",
    "رَبِّي": "আমার রব",
    "رَبُّنَا": "আমাদের রব",
    "رَبُّهَا": "তার রব",
    "وَلِرَبِّكَ": "এবং তোমার রবের জন্য",
    "سُبْحَانَهُ": "তিনি পবিত্র",
    "سُبْحَانَكَ": "আপনি পবিত্র",
    "إِنْ شَاءَ اللّٰهُ": "আল্লাহ ইচ্ছা করলে",
    "يَشَاءُ": "তিনি ইচ্ছা করেন",
}


def infer_combo_bn(combo_ar, base_bn, pos):
    if combo_ar in EXACT_BN:
        return EXACT_BN[combo_ar]

    base = base_bn.split("/")[0].strip()
    plain = strip_tashkeel(combo_ar)

    prefix_parts = []
    # Leading conjunctions / prepositions
    if plain.startswith("و") and len(plain) > 2:
        prefix_parts.append("এবং")
        plain = plain[1:]
    elif plain.startswith("ف") and len(plain) > 2:
        prefix_parts.append("অতঃপর")
        plain = plain[1:]
    elif plain.startswith("ا") and plain[1:2] in ("ف", "و", "ل", "ب"):
        prefix_parts.append("কি")
        plain = plain[1:]

    prep_suffix = ""
    if plain.startswith("ل") and len(plain) > 2 and not plain.startswith("لا"):
        prep_suffix = "র জন্য"
        plain = plain[1:]
    elif plain.startswith("ب") and len(plain) > 2:
        prep_suffix = " দ্বারা বা সাথে"
        plain = plain[1:]
    elif plain.startswith("ك") and len(plain) > 2:
        prep_suffix = "র মতো"
        plain = plain[1:]

    poss = ""
    if plain.endswith("هما"):
        poss = "তাদের দুজনের "
    elif plain.endswith("هم"):
        poss = "তাদের "
    elif plain.endswith("كم"):
        poss = "তোমাদের "
    elif plain.endswith("نا") and pos != "verb":
        poss = "আমাদের "
    elif plain.endswith("ها"):
        poss = "তার "
    elif plain.endswith("ه"):
        poss = "তাঁর "
    elif plain.endswith("ك") and len(plain) > 2:
        poss = "তোমার "
    elif plain.endswith("ي") and len(plain) > 2 and pos != "verb":
        poss = "আমার "

    core = f"{poss}{base}"
    if prep_suffix:
        core = f"{core}{prep_suffix}"
    if prefix_parts:
        core = f"{' '.join(prefix_parts)} {core}"
    return core.strip()


def short_hash(text):
    return hashlib.md5(text.encode("utf-8")).hexdigest()[:10]


with open(WORDS_JS, "r", encoding="utf-8") as f:
    raw_js = f.read()

data = json.loads(raw_js.split("window.QURAN_125_DATA = ")[1].rstrip(";\n"))

ar_tasks = {}
bn_tasks = {}

for w in data["words"]:
    new_combos = []
    for c in w["combos"]:
        ar_text = c["ar"] if isinstance(c, dict) else c
        bn_text = c["bn"] if isinstance(c, dict) and c.get("bn") else infer_combo_bn(ar_text, w["bn"], w["pos"])
        ar_key = f"c_ar_{short_hash(ar_text)}"
        bn_phrase = f'মানে হলো "{bn_text}"'
        bn_key = f"c_bn_{short_hash(bn_phrase)}"

        ar_tasks[ar_key] = ar_text
        bn_tasks[bn_key] = bn_phrase

        new_combos.append({
            "ar": ar_text,
            "bn": bn_text,
            "audioAr": f"audio/{ar_key}.mp3",
            "audioBn": f"audio/{bn_key}.mp3",
        })
    w["combos"] = new_combos

with open(WORDS_JS, "w", encoding="utf-8") as f:
    f.write("// ১২৫টি সর্বাধিক ব্যবহৃত কুরআনিক শব্দ (Dr. Abdulazeez Abdulraheem - Understand Al-Qur'an Academy)\n")
    f.write("window.QURAN_125_DATA = ")
    json.dump(data, f, ensure_ascii=False, indent=2)
    f.write(";\n")

print(f"Updated words_data.js. Arabic clips: {len(ar_tasks)}, Bengali clips: {len(bn_tasks)}")


def render_ar(item):
    key, text = item
    mp3_path = os.path.join(AUDIO_DIR, f"{key}.mp3")
    if os.path.exists(mp3_path) and os.path.getsize(mp3_path) > 300:
        return key
    with tempfile.TemporaryDirectory() as tmpdir:
        aiff_path = os.path.join(tmpdir, f"{key}.aiff")
        subprocess.run(["say", "-v", "Majed", "-r", "140", "-o", aiff_path, text], check=True)
        subprocess.run(
            ["ffmpeg", "-y", "-i", aiff_path, "-codec:a", "libmp3lame", "-qscale:a", "5", mp3_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
    return key


with ThreadPoolExecutor(max_workers=6) as ex:
    list(ex.map(render_ar, ar_tasks.items()))
print(f"Generated {len(ar_tasks)} Arabic combination MP3s.")


async def render_bn_all():
    sem = asyncio.Semaphore(5)

    async def gen_one(key, text):
        mp3_path = os.path.join(AUDIO_DIR, f"{key}.mp3")
        if os.path.exists(mp3_path) and os.path.getsize(mp3_path) > 300:
            return
        clean_text = text.replace('"', "")
        async with sem:
            for attempt in range(4):
                try:
                    comm = edge_tts.Communicate(clean_text, BN_VOICE)
                    await comm.save(mp3_path)
                    return
                except Exception as e:
                    if attempt == 3:
                        print(f"Failed {key}: {e}")
                    await asyncio.sleep(0.8)

    await asyncio.gather(*(gen_one(k, t) for k, t in bn_tasks.items()))


asyncio.run(render_bn_all())
print(f"Generated {len(bn_tasks)} Bengali meaning MP3s with {BN_VOICE}.")
