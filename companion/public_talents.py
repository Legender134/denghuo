"""Public talent points using the pinned game's class/replacement restore rules."""
from .public_source_data import CLASS_TALENTS

PREFIX = 'com.shatteredpixel.shatteredpixeldungeon.'
MAXIMUM = {'STRONGMAN': 3, 'WAND_PRESERVATION': 2, 'SPIRIT_FORM': 4}


ABILITY_PREFIX = 'actors.hero.abilities.'
SUBCLASSES = {
    'WARRIOR': ('BERSERKER', 'GLADIATOR'), 'MAGE': ('BATTLEMAGE', 'WARLOCK'),
    'ROGUE': ('ASSASSIN', 'FREERUNNER'), 'HUNTRESS': ('SNIPER', 'WARDEN'),
    'DUELIST': ('CHAMPION', 'MONK'), 'CLERIC': ('PRIEST', 'PALADIN'),
}
SUBCLASS_TALENTS = {
    'BERSERKER': ('ENDLESS_RAGE', 'DEATHLESS_FURY', 'ENRAGED_CATALYST'),
    'GLADIATOR': ('CLEAVE', 'LETHAL_DEFENSE', 'ENHANCED_COMBO'),
    'BATTLEMAGE': ('EMPOWERED_STRIKE', 'MYSTICAL_CHARGE', 'EXCESS_CHARGE'),
    'WARLOCK': ('SOUL_EATER', 'SOUL_SIPHON', 'NECROMANCERS_MINIONS'),
    'ASSASSIN': ('ENHANCED_LETHALITY', 'ASSASSINS_REACH', 'BOUNTY_HUNTER'),
    'FREERUNNER': ('EVASIVE_ARMOR', 'PROJECTILE_MOMENTUM', 'SPEEDY_STEALTH'),
    'SNIPER': ('FARSIGHT', 'SHARED_ENCHANTMENT', 'SHARED_UPGRADES'),
    'WARDEN': ('DURABLE_TIPS', 'BARKSKIN', 'SHIELDING_DEW'),
    'CHAMPION': ('VARIED_CHARGE', 'TWIN_UPGRADES', 'COMBINED_LETHALITY'),
    'MONK': ('UNENCUMBERED_SPIRIT', 'MONASTIC_VIGOR', 'COMBINED_ENERGY'),
    'PRIEST': ('HOLY_LANCE', 'HALLOWED_GROUND', 'MNEMONIC_PRAYER'),
    'PALADIN': ('LAY_ON_HANDS', 'AURA_OF_PROTECTION', 'WALL_OF_LIGHT'),
}
ARMOR_TALENTS = {
    'warrior.HeroicLeap': ('BODY_SLAM', 'IMPACT_WAVE', 'DOUBLE_JUMP'),
    'warrior.Shockwave': ('EXPANDING_WAVE', 'STRIKING_WAVE', 'SHOCK_FORCE'),
    'warrior.Endure': ('SUSTAINED_RETRIBUTION', 'SHRUG_IT_OFF', 'EVEN_THE_ODDS'),
    'mage.ElementalBlast': ('BLAST_RADIUS', 'ELEMENTAL_POWER', 'REACTIVE_BARRIER'),
    'mage.WildMagic': ('WILD_POWER', 'FIRE_EVERYTHING', 'CONSERVED_MAGIC'),
    'mage.WarpBeacon': ('TELEFRAG', 'REMOTE_BEACON', 'LONGRANGE_WARP'),
    'rogue.SmokeBomb': ('HASTY_RETREAT', 'BODY_REPLACEMENT', 'SHADOW_STEP'),
    'rogue.DeathMark': ('FEAR_THE_REAPER', 'DEATHLY_DURABILITY', 'DOUBLE_MARK'),
    'rogue.ShadowClone': ('SHADOW_BLADE', 'CLONED_ARMOR', 'PERFECT_COPY'),
    'huntress.SpectralBlades': ('FAN_OF_BLADES', 'PROJECTING_BLADES', 'SPIRIT_BLADES'),
    'huntress.NaturesPower': ('GROWING_POWER', 'NATURES_WRATH', 'WILD_MOMENTUM'),
    'huntress.SpiritHawk': ('EAGLE_EYE', 'GO_FOR_THE_EYES', 'SWIFT_SPIRIT'),
    'duelist.Challenge': ('CLOSE_THE_GAP', 'INVIGORATING_VICTORY', 'ELIMINATION_MATCH'),
    'duelist.ElementalStrike': ('ELEMENTAL_REACH', 'STRIKING_FORCE', 'DIRECTED_POWER'),
    'duelist.Feint': ('FEIGNED_RETREAT', 'EXPOSE_WEAKNESS', 'COUNTER_ABILITY'),
    'cleric.AscendedForm': ('DIVINE_INTERVENTION', 'JUDGEMENT', 'FLASH'),
    'cleric.Trinity': ('BODY_FORM', 'MIND_FORM', 'SPIRIT_FORM'),
    'cleric.PowerOfMany': ('BEAMING_RAY', 'LIFE_LINK', 'STASIS'),
    'Ratmogrify': ('RATSISTANCE', 'RATLOMACY', 'RATFORCEMENTS'),
}
SAME_TIER = {tier: frozenset(name for tiers in CLASS_TALENTS.values() for name in tiers[tier])
             for tier in (1, 2, 3)}


def restored_names(names, replacements):
    """Restore the game's one-step original-to-final mapping, in source order."""
    return [replacements.get(name, name) for name in names]


def saved_points(hero, tier, name, maximum):
    saved = hero.get('talents_tier_' + str(tier), {})
    value = saved.get(name, 0) if isinstance(saved, dict) else None
    return min(value, maximum) if type(value) is int and value >= 0 else None


def class_tiers(hero):
    cls = hero.get('class')
    if not isinstance(cls, str) or cls not in CLASS_TALENTS:
        return None
    replacements = hero.get('replacements', {})
    if not isinstance(replacements, dict):
        return None
    base = CLASS_TALENTS[cls]
    originals = {name: tier for tier, names in base.items() for name in names}
    for original, replacement in replacements.items():
        tier = originals.get(original)
        if tier is None or not isinstance(replacement, str) or replacement not in SAME_TIER[tier]:
            return None
    tiers = {tier: restored_names(names, replacements) for tier, names in base.items()}
    return None if any(len(names) != len(set(names)) for names in tiers.values()) else tiers


def armor_key(ability):
    name = ability.get('__className') if isinstance(ability, dict) else None
    prefix = PREFIX + ABILITY_PREFIX
    if isinstance(name, str) and name.startswith(prefix):
        relative = name[len(prefix):]
        if relative in ARMOR_TALENTS:
            return relative
    return None


def armor_talents(hero):
    ability = hero.get('armorAbility')
    if ability is None:
        return '', ()
    relative = armor_key(ability)
    if relative is None or (relative != 'Ratmogrify' and relative.split('.')[0].upper() != hero.get('class')):
        return None
    return ABILITY_PREFIX + relative.lower(), (*ARMOR_TALENTS[relative], 'HEROIC_ENERGY')


def talent_tiers(hero):
    """A bad armor choice leaves tiers 1–3 readable for individual spell checks."""
    tiers = class_tiers(hero)
    subclass = hero.get('subClass', 'NONE')
    if tiers is None or subclass not in ('NONE', *SUBCLASSES[hero['class']]):
        return None, None
    tiers[3].extend(SUBCLASS_TALENTS.get(subclass, ()))
    armor = armor_talents(hero)
    tiers[4] = armor[1] if armor is not None else None
    return tiers, armor


def talent_points(hero, name):
    """Absent points restore to zero; malformed or unsupported contexts stay unknown.

    Hero.pointsInTalent returns the first eligible talent. Class replacements are
    applied before saved tier values, and armor talents are not metamorphed.
    """
    cls = hero.get('class')
    if not isinstance(cls, str) or cls not in CLASS_TALENTS or name not in MAXIMUM:
        return None
    replacements = hero.get('replacements', {})
    if not isinstance(replacements, dict):
        return None
    for tier in range(1, 5):
        saved = hero.get('talents_tier_' + str(tier), {})
        if not isinstance(saved, dict):
            return None
        eligible = []
        if tier <= 3:
            eligible = restored_names(CLASS_TALENTS[cls][tier], replacements)
            if not all(isinstance(value, str) for value in eligible):
                return None
        else:
            ability = hero.get('armorAbility')
            if ability is not None and not isinstance(ability, dict):
                return None
            eligible = ARMOR_TALENTS.get(armor_key(ability), ())
        if name in eligible:
            return saved_points(hero, tier, name, MAXIMUM[name])
    return 0
