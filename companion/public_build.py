"""Public talents and selected armor ability, never action readiness.

Talent restore and armor talent lists, SPD 4.0.2,
57a4e06a4caf162446d1c28caa7983f0493fecf0, GPL-3.0-or-later.
Oleg Dolya 2012-2015; Evan Debenham 2014-2026.
"""
from .public_talents import ABILITY_PREFIX, ARMOR_TALENTS, armor_talents, class_tiers, saved_points, talent_tiers

TALENT_PREFIX = 'actors.hero.talent.'
LIMITS = '公开已投入点数；触发条件、充能、冷却和目标仍需核对，不代表当前可施放。'


def project_build(game, catalog):
    hero = game.get('hero') or {}
    result = {'state': 'unknown', 'talents': {}, 'ability': None,
              'conditions': '当前天赋与护甲能力来源未确认；百科点数为独立示例。'}
    if not isinstance(hero, dict) or type(game.get('version')) is not int or game['version'] != catalog.data['version_code']:
        return result
    tiers, armor = talent_tiers(hero)
    if tiers is None or armor is None:
        return result
    for tier, names in tiers.items():
        for name in names:
            points = saved_points(hero, tier, name, max(2, tier))
            if points is None:
                row = {'state': 'unknown', 'points': None, 'conditions': '此天赋保存点数未确认；百科点数为独立示例。'}
            else:
                row = {'state': 'learned' if points else 'not_learned', 'points': points,
                       'conditions': f'公开天赋已投入 {points} 点。' + LIMITS}
            result['talents'][TALENT_PREFIX + name.lower()] = {**row, 'tier': tier}
    result.update(state='known', conditions=LIMITS)
    if armor[0]:
        summary = []
        for name in armor[1]:
            identity = TALENT_PREFIX + name.lower()
            row = result['talents'][identity]
            title = catalog.entry_index.get(identity, {}).get('name', '相关天赋')
            summary.append(title + ' ' + (str(row['points']) + ' 点' if row['points'] is not None else '点数未确认'))
        result['ability'] = {'id': armor[0], 'state': 'selected',
                             'conditions': '已选择此护甲能力；' + '；'.join(summary) + '。' + LIMITS}
    return result


def build_context(snapshot, identity):
    from .decisions import source
    data = {} if snapshot.get('error') else snapshot.get('data') or {}
    build = data.get('hero', {}).get('build') or {}
    field = 'talent' if identity.startswith(TALENT_PREFIX) else 'shielding_dew'
    if identity.startswith(ABILITY_PREFIX):
        ability = build.get('ability')
        return {'params': {}, 'skill_state': 'selected', 'conditions': ability['conditions']} if ability and ability['id'] == identity else {
            'params': {}, 'skill_state': 'unknown', 'conditions': '未确认当前选择此护甲能力；以下为独立参考。'}
    if not identity.startswith(TALENT_PREFIX) and identity not in ('items.waterskin', 'items.dewdrop'):
        return {}
    talent = identity if field == 'talent' else TALENT_PREFIX + 'shielding_dew'
    row = build.get('talents', {}).get(talent)
    if row is None:
        row = ({'state': 'not_applicable', 'points': 0, 'conditions': '当前职业与转职不提供此天赋，按未投入 0 点参考。'}
               if build.get('state') == 'known' else {'state': 'unknown', 'points': None, 'conditions': '当前天赋点数未确认；请核对独立示例。'})
    points = row['points']
    known = type(points) is int and 0 <= points <= 4
    label = source(snapshot)['label'] + (f' · 此天赋已投入 {points} 点' if known else ' · 天赋点数未确认')
    params = {field: points} if known else {}
    if field == 'shielding_dew':
        from .decisions import public_context
        public = public_context(snapshot)
        if 'current_shield' in public:
            params['current_shield'] = public['current_shield']
        items = data.get('items', [])
        vials = [item for item in items if item.get('kind') == 'VialOfBlood']
        if not vials and build.get('state') == 'known':
            params['vial'] = -1
        elif len(vials) == 1 and vials[0].get('known') and vials[0].get('available') and vials[0].get('level_known') and type(vials[0].get('level')) is int and -1 <= vials[0]['level'] <= 3:
            params['vial'] = vials[0]['level']
        water = [item for item in items if item.get('key') == 'items.waterskin' and item.get('known') and item.get('available')]
        if identity == 'items.waterskin' and len(water) == 1 and type(water[0].get('volume')) is int:
            params['dew_volume'] = water[0]['volume']
    origins = {key: source(snapshot)['label'] for key in params}
    origins[field] = label
    return {'params': params, 'field_origins': origins,
            'skill_state': row['state'], 'conditions': row['conditions']}
