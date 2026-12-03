"""Build a local Chinese reference catalog from the pinned upstream checkout."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.numeric_catalog import enrich
from tools.build_numeric_rules import build, attach_catalog, UPSTREAM, COMMIT, VERSION, VERSION_CODE
from tools.alchemy_catalog import attach as attach_alchemy
from tools.build_monster_reference import build as build_monsters
from tools.publish_generation import publish_generation

SRC = UPSTREAM / "core/src/main/java/com/shatteredpixel/shatteredpixeldungeon"
OUTPUTS = ("catalog.json", "numeric_rules.json", "monster_reference.json", "forecast_items.json")


def properties(text):
    result = {}
    for line in text.splitlines():
        if not line or line.startswith(("#", "!")) or "=" not in line:
            continue
        key, value = line.split("=", 1)
        result[key.strip()] = value.replace(r"\n", "\n").replace(r"\t", "\t")
    return result


def recipes(entries):
    """Read declarative SimpleRecipe arrays; never evaluate an arbitrary Java expression."""
    by_class={row['id'].rsplit('.',1)[-1]:row for row in entries if '$' not in row['id'] and not row['id'].endswith('.ability')}
    count=0
    pattern=r'inputs\s*=\s*new\s+Class\[\]\s*\{([^}]+)\};\s*inQuantity\s*=\s*new\s+int\[\]\s*\{([^}]+)\};\s*cost\s*=\s*(\d+)\s*;\s*output\s*=\s*(\w+)\.class\s*;\s*outQuantity\s*=\s*(\w+)\s*;'
    for path in sorted(SRC.rglob('*.java'), key=Path.as_posix):
        text=re.sub(r'/\*.*?\*/|//[^\n]*','',path.read_text(encoding='utf-8'),flags=re.S)
        for match in re.finditer(pattern,text,re.S):
            names=re.findall(r'(\w+)\.class',match[1]);amounts=match[2].split(',');output=by_class.get(match[4].lower())
            quantity=match[5]
            if not quantity.isdigit():
                value=re.search(r'\b'+re.escape(quantity)+r'\s*=\s*(\d+)\s*;',text)
                if not value:continue
                quantity=value[1]
            if not output or len(names)!=len(amounts) or any(not a.strip().isdigit() for a in amounts) or any(n.lower() not in by_class for n in names):continue
            output.setdefault('recipes',[]).append({'cost':int(match[3]),'quantity':int(quantity),'inputs':[{'name':by_class[n.lower()]['name'],'quantity':int(a)} for n,a in zip(names,amounts)]})
            count+=1
    return count


def catalog_documents():
    messages = {}
    for group in ("items", "actors", "plants", "levels"):
        path = UPSTREAM / f"core/src/main/assets/messages/{group}/{group}_zh.properties"
        messages.update(properties(path.read_text(encoding="utf-8")))
    tiers = {}
    class_armors = []
    for folder in ("items/weapon/melee", "items/armor"):
        for path in sorted((SRC / folder).glob("*.java"), key=Path.as_posix):
            text = path.read_text(encoding="utf-8")
            match = re.search(r"\btier\s*=\s*(\d+)\s*;", text)
            if not match and folder.endswith("armor"):
                match = re.search(r"super\(\s*(\d+)\s*\)", text)
            if match:
                tiers[path.stem] = int(match[1])
            if re.search(r"\bextends\s+ClassArmor\b", text):
                class_armors.append(path.stem)
    artifact_caps = {}
    for path in sorted((SRC / "items/artifacts").glob("*.java"), key=Path.as_posix):
        match = re.search(r"\blevelCap\s*=\s*(\d+)\s*;", path.read_text(encoding="utf-8"))
        if match and int(match[1]) > 0:
            artifact_caps[path.stem] = int(match[1])
    terrain_text = (SRC / "levels/Terrain.java").read_text(encoding="utf-8")
    terrain = {int(number): name for name, number in re.findall(r"public static final int (\w+)\s*=\s*(\d+);", terrain_text)}
    exotic_to_regular = {}
    for relative in ("items/potions/exotic/ExoticPotion.java", "items/scrolls/exotic/ExoticScroll.java"):
        text = (SRC / relative).read_text(encoding="utf-8")
        for regular, exotic in re.findall(r"regToExo\.put\(\s*(\w+)\.class,\s*(\w+)\.class\s*\)", text):
            exotic_to_regular[exotic] = regular
    entries = []
    for key, name in messages.items():
        if not key.endswith(".name"):
            continue
        stem = key[:-5]
        desc = messages.get(stem + ".desc", "")
        if stem == "items.artifacts.sandalsofnature":
            desc = messages.get(stem + ".desc_1", desc)
        modifier = any(part in stem for part in (".enchantments.", ".glyphs.", ".curses."))
        if not desc or ("%" in name and not modifier):
            continue
        if modifier:
            name = re.sub(r"%(?:\d+\$)?[\d.]*[sdf]", "", name).replace("_", "").strip().strip("之")
        category = "物品" if stem.startswith("items.") else "敌人与角色" if stem.startswith("actors.mobs.") else "状态" if stem.startswith("actors.buffs.") else "植物" if stem.startswith("plants.") else "地形与机关"
        if modifier:
            category = "附魔与刻印"
        elif stem.startswith("actors.hero."):
            category = "天赋与能力"
        elif stem.startswith("actors.blobs."):
            category = "状态"
        entries.append({"id": stem, "name": name, "description": desc,
                        "category": category, "hint": messages.get(stem + ".hint", "")})
    # Hunger names are selected dynamically in the game, rather than a .name key.
    hunger = "actors.buffs.hunger"
    if all(hunger+suffix in messages for suffix in (".hungry", ".starving", ".desc")):
        entries.append({"id":hunger, "name":messages[hunger+".hungry"]+" / "+messages[hunger+".starving"],
                        "description":"饥饿时："+messages[hunger+".desc_intro_hungry"]+"\n\n极度饥饿时："+messages[hunger+".desc_intro_starving"]+messages[hunger+".desc"],
                        "category":"状态", "hint":""})
    enrich(entries, SRC, messages, tiers)
    rules = build()
    attach_catalog(entries, messages, rules)
    recipe_count=recipes(entries)
    numeric_count = sum(bool(row.get("numbers")) for row in entries)
    data = {"version": VERSION, "version_code": VERSION_CODE, "numeric_count": numeric_count,
            "commit": COMMIT,
            "source": "https://github.com/00-Evan/shattered-pixel-dungeon",
            "license": "GPL-3.0-or-later", "messages": messages,
            "tiers": tiers, "terrain": terrain, "entries": entries, "exotic_to_regular": exotic_to_regular,
            "artifact_caps": artifact_caps, "class_armors": sorted(class_armors)}
    alchemy_count = attach_alchemy(data, UPSTREAM)
    monsters = build_monsters(rules, data, UPSTREAM)
    entries.extend(dict(row) for row in monsters['extra_catalog_entries'])
    data['enemy_ids'] = sorted(monsters['monsters'])
    # Alchemy adds canonical seed entries; attach every final entry to its source.
    attach_catalog(entries, messages, rules)
    prefix = 'com.shatteredpixel.shatteredpixeldungeon.'
    entry_ids = {row['id'] for row in entries}
    data['numeric_class_ids'] = sorted(key[len(prefix):] for key in rules['classes']
                                       if key.startswith(prefix) and key[len(prefix):] not in entry_ids)
    print(f"Catalog: {len(entries)} entries, {len(messages)} messages, {len(tiers)} equipment tiers, {recipe_count} recipes, {alchemy_count} verified alchemy adapters")
    return data, rules, monsters, forecast_items(entries)


def forecast_items(entries):
    source = ROOT / "third_party/seed_seeker"
    receipt = json.loads((source / "source.json").read_bytes())
    if (receipt["game_version"], receipt["game_commit"]) != (VERSION, COMMIT):
        raise ValueError("Forecast engine targets a different game revision")
    path = "crates/seedfinder-core/src/catalog.rs"
    with ZipFile(source / "engine-source.zip") as archive:
        raw = archive.read(path)
    hashes = {row["path"]: row["sha256"] for row in receipt["source_files"]}
    if hashlib.sha256(raw).hexdigest() != hashes[path]:
        raise ValueError("Forecast engine item catalog digest mismatch")
    table = raw.decode().split("pub const ITEMS: &[ItemDefinition] = &[", 1)[1].split("\n];", 1)[0]
    pattern = r'item!\(\s*(\w+),\s*"([^"]+)",\s*"[^"]+",\s*"([^"]+)",\s*(\w+),\s*(?:Some\((\d+)\)|None),'
    rows = re.findall(pattern, table)
    if not rows or len(rows) != table.count("item!("):
        raise ValueError("Incomplete forecast engine item table")
    by_class = {}
    for entry in entries:
        if entry["id"].startswith("items."):
            by_class.setdefault(entry["id"].rsplit(".", 1)[-1], []).append(entry)
    items = []
    for variant, identity, english, kind, tier in rows:
        # The Rust enum uses short variants for the game's glove, wand and ring classes.
        name = {"StuddedGloves": "Gloves", "StoneGauntlet": "Gauntlet"}.get(variant, variant)
        if kind in ("Wand", "Ring"):
            name = kind + "Of" + variant.removeprefix(kind)
        entry, = by_class[name.lower()]
        items.append({"id": identity, "class": name, "kind": kind, "key": entry["id"], "name": entry["name"],
                      "english_name": english, "description": entry["description"], "tier": int(tier) if tier else None})
    return {"game_version": VERSION, "game_commit": COMMIT, "engine_commit": receipt["commit"], "items": items}


def validate_catalog(staged, digests):
    if {path.name for path in staged.iterdir()} != set(OUTPUTS):
        raise ValueError("Incomplete catalog generation")
    documents = []
    for name in OUTPUTS:
        raw = (staged / name).read_bytes()
        if hashlib.sha256(raw).digest() != digests[name]:
            raise ValueError(f"Staged catalog digest mismatch: {name}")
        documents.append(json.loads(raw))
    catalog, rules, monsters, forecast = documents
    receipt = json.loads((ROOT / "third_party/seed_seeker/source.json").read_bytes())
    if (any((d["version"], d["commit"]) != (VERSION, COMMIT) for d in (catalog, rules, monsters))
            or catalog["version_code"] != VERSION_CODE
            or (forecast["game_version"], forecast["game_commit"], forecast["engine_commit"])
            != (VERSION, COMMIT, receipt["commit"])):
        raise ValueError("Staged catalog game revision mismatch")
    entries = {row["id"] for row in catalog["entries"]}
    coverage = rules["coverage"]
    source_hashes = {row["path"]: row["sha256"] for row in coverage["files"]}
    if (not entries or len(entries) != len(catalog["entries"]) or len(entries) != rules["entry_coverage"]["total"]
            or coverage["class_count"] != len(rules["classes"]) or coverage["uncovered_literals"]
            or not coverage["file_count"] == len(source_hashes) == len(coverage["files"])
            or set(catalog["enemy_ids"]) != monsters["monsters"].keys()
            or not set(catalog["enemy_ids"]) <= entries
            or any(source_hashes.get(p) != h for p, h in monsters["verified_source_files"].items())
            or not forecast["items"] or len({row["id"] for row in forecast["items"]}) != len(forecast["items"])
            or any(row["key"] not in entries for row in forecast["items"])):
        raise ValueError("Inconsistent staged catalog coverage or source digests")


def build_catalog(output=ROOT / "data"):
    output = Path(output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".catalog-build-", dir=output.parent) as temporary:
        staged = Path(temporary) / "data"
        staged.mkdir()
        digests = {}
        for name, document in zip(OUTPUTS, catalog_documents(), strict=True):
            text = json.dumps(document, ensure_ascii=False, sort_keys=name == "monster_reference.json",
                              separators=(",", ":"))
            raw = (text + "\n").encode("utf-8")
            (staged / name).write_bytes(raw)
            digests[name] = hashlib.sha256(raw).digest()
        validate_catalog(staged, digests)
        publish_generation(staged, output)


def main(argv=()):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "data")
    build_catalog(parser.parse_args(argv).output)


if __name__ == "__main__":
    main(sys.argv[1:])
