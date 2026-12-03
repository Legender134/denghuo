"""Shared user workflows for knowledge, help and desktop preferences."""
import copy
import os
from pathlib import Path

from .decisions import public_context, source, healing_context, dot_context, dot_origins
from .public_skills import skill_context
from .play_state import SettingsConflict

COMMON = ('items.potions.potionofhealing', 'items.waterskin', 'items.scrolls.scrollofupgrade',
          'items.scrolls.scrollofidentify', 'items.scrolls.scrollofremovecurse')


def workspace_status(session):
    from .alchemy import status as alchemy_status
    stored = session.knowledge.status()
    snap = session.snapshot()
    entries = session.catalog.entry_index
    context = public_context(snap)
    provenance = source(snap)
    # This transient stamp stays in memory and is never written into a saved plan.
    stamp = [snap.get('started'), snap['settings'].get('save_root'),
             snap['settings']['mode'], snap.get('active_slot'), snap.get('revision'), snap.get('modified')]
    current = []
    data = {} if snap.get('error') else snap.get('data') or {}
    for item in data.get('items', []):
        if not (item.get('known') or item.get('revealed') is True) or item.get('available') is not True or item.get('key') not in entries:
            continue
        params = dict(context)
        if item.get('level') is not None:
            params['level'] = item['level']
        if item.get('tier') is not None:
            params['tier'] = item['tier']
        if type(item.get('volume')) is int:
            params['dew_volume'] = item['volume']
        specific = skill_context(snap, item['key'])
        params.update(specific.get('params', {}))
        level_applies = item.get('level_applicable', item['key'].startswith(('items.weapon.', 'items.armor.', 'items.wands.', 'items.rings.', 'items.artifacts.', 'items.trinkets.')))
        origin = ('not_applicable' if not level_applies else 'unknown' if item.get('level') is None else
                  'revealed' if item.get('revealed') and not item.get('game_level_known') else 'known')
        current.append({**entries[item['key']], 'lookup_label': item['name'] + ' · ' + provenance['label'],
                        'lookup_context': {'params': params, 'stamp': stamp,
                                           'level_origin': origin, 'level_unknown': origin == 'unknown', 'level_applicable': level_applies,
                                           'mode': provenance['mode'], 'source': provenance,
                                           'source_label': provenance['label'],
                                           'conditions': ('角色总力量已按公开条件计算；其他加成仍需核对' if data.get('character_scene', {}).get('strength', {}).get('usable') else '基础力量参考；总力量条件尚未确认，请核对戒指、天赋与临时状态')}})
        base = current[-1]
        if item.get('revealed'):
            base['lookup_label'] += ' · 已主动揭示'
            base['lookup_context']['conditions'] += '；已主动揭示存档中的物品资料，未改变游戏鉴定状态'
        if specific:
            base['lookup_context']['field_origins'] = specific.get('field_origins', {})
            base['lookup_context']['conditions'] += '；' + specific.get('conditions', '')
        if item.get('revealed'):
            origins=base['lookup_context'].setdefault('field_origins', {})
            if origin=='revealed': origins['level']='已主动揭示的存档等级'
            if 'tier' in params: origins['tier']='存档物品阶数 · 主动揭示模式'
        related = [{**row, 'lookup_label': row['name'] + ' · ' + provenance['label'],
                    'lookup_context': {**base['lookup_context'], 'params': dict(params), 'ignore_drafts': True, 'capture_context': True,
                                       'conditions': row['conditions']}} for row in item.get('related', [])]
        base.update(name=item['name'], description=item['description'], related=related, user_note=item.get('user_note'))
        base['lookup_context']['user_note'] = item.get('user_note')
        if item.get('user_note') and item['user_note']['title']:
            base['lookup_label'] += ' · 用户记录：' + item['user_note']['title']
        base['lookup_context']['conditions'] += '；' + ' · '.join(item.get('details', []))
        current.extend(related)
    for buff in data.get('buffs', []):
        identity = buff.get('reference_id') or 'actors.buffs.' + buff['kind'].lower()
        if identity not in entries or any(row['id'] == identity for row in current):
            continue
        params = dict(context)
        fields = healing_context(buff) if identity == 'actors.buffs.healing' else dot_context(buff)
        params.update(fields)
        conditions = ('公开当前护盾已带入；其余强度、时长与条件需另行填写' if 'current_shield' in context else '只确认状态存在；剩余强度、时长与其他条件需另行填写')
        origins = {}
        if identity in ('actors.buffs.corrosion', 'items.armor.glyphs.viscosity$defereddamage'):
            origins = dot_origins(fields)
            conditions = ('只带入游戏公开显示值；酸蚀隐藏小数按范围计算，精确值须明确手填假设；缺失条件保持待确认。'
                          '基础伤害不等同最终生命损失，不预测行动时序、后续续酸雾或新增延缓池。')
        if identity == 'actors.buffs.healing':
            labels = {'power':'剩余治疗池（已包含原饰物加成）', 'healing_percent':'当前恢复百分比', 'healing_flat':'当前固定恢复', 'vial':'当前治疗来源的试管限速'}
            origins = {key:provenance['label']+' · '+labels[key] for key in fields}
            conditions = ('公开剩余治疗池和恢复速度已带入，不再次放大剩余额度；下一次恢复是该保存记录的参考'
                          if len(fields) == 4 else '只带入已确认的治疗条件；缺失的治疗池、速度或试管限速需另行填写，不套用药剂示例')
        current.append({**entries[identity], 'lookup_label': entries[identity]['name'] + ' · ' + provenance['label'],
                        'lookup_context': {'params': params, 'stamp': stamp, 'field_origins':origins,
                                           'level_origin': 'example', 'mode': provenance['mode'],
                                           'source': provenance, 'source_label': provenance['label'],
                                           'conditions': conditions}})
    for identity, skill in data.get('hero', {}).get('skills', {}).items():
        if skill.get('state') != 'learned' or identity not in entries:
            continue
        specific = skill_context(snap, identity)
        current.append({**entries[identity], 'lookup_label': entries[identity]['name'] + ' · 已学技能 · ' + provenance['label'],
                        'lookup_context': {**specific, 'params': {**context, **specific['params']}, 'stamp': stamp,
                                           'level_origin': 'example', 'mode': provenance['mode'], 'source': provenance,
                                            'source_label': provenance['label']}})
    build = data.get('hero', {}).get('build') or {}
    selected = [(identity, '已投入天赋') for identity, row in build.get('talents', {}).items() if row['state'] == 'learned']
    if build.get('ability'):
        selected.append((build['ability']['id'], '已选择护甲能力'))
    for identity, label in selected:
        if identity not in entries:
            continue
        specific = skill_context(snap, identity)
        current.append({**entries[identity], 'lookup_label': entries[identity]['name'] + ' · ' + label + ' · ' + provenance['label'],
                        'lookup_context': {**specific, 'params': {**context, **specific['params']}, 'stamp': stamp,
                                           'level_origin': 'example', 'mode': provenance['mode'], 'source': provenance,
                                           'source_label': provenance['label']}})
    return {**stored, 'favorite_ids': list(stored['favorites']),
            'favorites': [{**entries[identity], 'available':True} if identity in entries else {
                'id':identity,'name':identity,'available':False,'type_label':'当前资料不可用 · 原收藏保留'}
                for identity in stored['favorites']],
            'recent': [{**entries[row['entry']], 'opened': row['opened']} for row in stored['recent']
                       if row['entry'] in entries],
            'current': current, 'common': [entries[identity] for identity in COMMON if identity in entries],
            'revision': session.knowledge.generation, 'alchemy': alchemy_status(session, snap),
            'character_scene': {'current': data.get('character_scene'), 'source': provenance, 'stamp': stamp}}


def workspace_action(session, payload):
    if not isinstance(payload, dict):
        raise ValueError('资料库请求格式不正确')
    action = payload.get('action')
    store = session.knowledge
    if action == 'character-calculate':
        from .character_scene import calculate_scene
        if set(payload) != {'action', 'params'}:
            raise ValueError('角色条件计算请求格式不正确')
        return calculate_scene(payload['params'])
    if action == 'alchemy-calculate':
        from .alchemy import calculate
        if set(payload) != {'action', 'params'}:
            raise ValueError('炼金计算请求格式不正确')
        args, result = calculate(session.catalog, payload['params'])
        return {'params': args, 'result': result}
    if action == 'alchemy-discover':
        from .alchemy_flow import discover
        if set(payload) != {'action', 'params'}:
            raise ValueError('炼金发现请求格式不正确')
        return discover(session.catalog, payload['params'], session.values)
    if action == 'alchemy-resources':
        from .alchemy import resources_from_snapshot
        if set(payload) != {'action'}:
            raise ValueError('炼金资源请求格式不正确')
        return resources_from_snapshot(session)
    if action in ('remember', 'favorite'):
        entry = payload.get('entry')
        removing = action=='favorite' and payload.get('enabled') is False
        if not isinstance(entry, str):
            raise ValueError('资料条目尚未收录')
        if not removing and entry not in session.catalog.entry_index:
            allowed = session.catalog.numeric_class_ids
            known = (entry in allowed if allowed is not None else
                     'com.shatteredpixel.shatteredpixeldungeon.' + entry in session.rules.classes)
            if not known:
                raise ValueError('资料条目尚未收录')
        if action == 'remember':
            store.remember(entry)
        else:
            store.favorite(entry, payload.get('enabled'))
        return {'revision': store.generation, 'recovery_warning': store.recovery_warning}
    if action == 'save':
        return {'plan': store.save(payload.get('name'), payload.get('kind'), payload.get('entry'),
                                   payload.get('params'), payload.get('source'), payload.get('record_id'),
                                   payload.get('expected_record_revision'), note=payload.get('note')),
                'revision': store.generation, 'recovery_warning': store.recovery_warning}
    if action == 'remove':
        if payload.get('confirmed') is not True:
            raise ValueError('请确认移除所选方案；收藏、游戏与备份不会删除')
        store.remove(payload.get('id'), payload.get('expected_record_revision'))
        return {'revision': store.generation}
    if action == 'repair-preview':
        return store.repair_preview(payload.get('source', 'current'))
    if action == 'repair-export':
        return {'content':store.repair_export(payload.get('expected'), payload.get('source', 'current')).decode('utf-8'),
                'filename':'denghuo-healthy-knowledge.json'}
    if action == 'repair':
        return store.repair(payload.get('expected'), payload.get('confirmed'), payload.get('source', 'current'))
    raise ValueError('不支持的资料库操作')


def play_status(session):
    prefs = session.play_preferences
    with session.lock:
        caps = copy.deepcopy(session.ui_capabilities)
        manager_available = session.manager_available
    with prefs.lock:
        return {'settings': copy.deepcopy(prefs.values), 'error': prefs.error,
                'revision': prefs.generation,
                'desktop_available': bool(manager_available and caps.get('play_available')),
                'desktop_status': caps}


def update_play(session, payload):
    if not isinstance(payload, dict) or set(payload) != {'settings', 'revision'}:
        raise ValueError('游玩设置请求格式不正确')
    prefs = session.play_preferences
    with prefs.lock:
        prefs.update(payload['settings'], expected_generation=payload['revision'])
        result = play_status(session)
    if session.manager_available:
        session.manager_commands.put(('play_settings_changed', result['revision']))
    return result


def reload_play(session, payload):
    if not isinstance(payload, dict) or set(payload) != {'revision'} or type(payload['revision']) is not int:
        raise ValueError('重新读取游玩设置请求格式不正确')
    prefs = session.play_preferences
    with prefs.lock:
        if prefs.generation != payload['revision']:
            raise SettingsConflict('另一窗口刚修改配置，请先查看当前已保存设置再重新读取')
        prefs.reload(expected_generation=payload['revision'])
        result = play_status(session)
    if session.manager_available:
        session.manager_commands.put(('play_settings_changed', result['revision']))
    return result


def help_status(session):
    from .support import help_status as support_status
    result = support_status(session)
    result['links'] = [{'label': '灯火项目与问题反馈', 'url': 'https://github.com/Legender134/denghuo'},
                       {'label': '原游戏与玩法资料', 'url': 'https://github.com/00-Evan/shattered-pixel-dungeon'}]
    # Paths are for explicitly opening this instance's local files, never diagnostic exports.
    result['locations'] = {'data': {'label': '助手数据目录', 'available': session.config_path.parent.is_dir()},
                           'log': {'label': '本次运行日志', 'available': bool(session.log_path and session.log_path.is_file())}}
    return result


def open_support_location(session, payload):
    if not isinstance(payload, dict) or set(payload) != {'action'}:
        raise ValueError('本地帮助请求格式不正确')
    action = payload['action']
    if action == 'open-data':
        path = session.config_path.parent
    elif action == 'open-log':
        path = session.log_path
    else:
        raise ValueError('不支持的本地帮助操作')
    if path is None or not Path(path).exists():
        raise ValueError('本次运行尚未建立这个本地位置，请先查看排查摘要')
    if os.name != 'nt':
        raise ValueError('此运行环境无法打开 Windows 本地文件；可先导出排查摘要')
    try:
        os.startfile(str(path))
    except OSError as exc:
        raise ValueError('本地位置未能打开，请检查系统文件关联或数据目录权限') from exc
    return {'opened': True}
