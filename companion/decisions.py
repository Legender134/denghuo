"""Public-context decision paths; no hidden identities or game actions."""
from __future__ import annotations

FOODS = {kind: 'items.food.'+kind.lower() for kind in (
    'Food', 'SmallRation', 'SupplyRation', 'Pasty', 'Berry', 'ChargrilledMeat',
    'StewedMeat', 'FrozenCarpaccio', 'MysteryMeat', 'MeatPie', 'PhantomMeat', 'Blandfruit')}

RESOURCES = {
    'PotionOfHealing':('核对治疗','items.potions.potionofhealing'),
    'Waterskin':('核对露珠恢复','items.waterskin'),
    'PotionOfShielding':('核对护盾','items.potions.exotic.potionofshielding'),
    'PotionOfInvisibility':('核对脱离接触','items.potions.potionofinvisibility'),
    'ScrollOfTeleportation':('核对转移','items.scrolls.scrollofteleportation'),
    'StoneOfBlink':('核对定向转移','items.stones.stoneofblink'),
    'ScrollOfRemoveCurse':('核对解咒','items.scrolls.scrollofremovecurse'),
    'ScrollOfIdentify':('核对鉴定','items.scrolls.scrollofidentify'),
    'PotionOfStrength':('核对力量成长','items.potions.potionofstrength'),
    'ScrollOfUpgrade':('核对升级风险','items.scrolls.scrollofupgrade'),
    **{kind:('核对进食',entry) for kind,entry in FOODS.items()},
}
RISK_REFERENCES = {
    'critical_hp':('items.potions.potionofhealing','actors.buffs.healing'),
    'low_hp':('actors.buffs.healing',),
    'burning':('actors.buffs.burning','actors.buffs.levitation'),
    'ooze':('actors.buffs.ooze',),
    'corrosion':('actors.buffs.corrosion',),
    'dot':('actors.buffs.poison','actors.buffs.bleeding','items.armor.glyphs.viscosity$defereddamage'),
    'roots':('actors.buffs.roots','items.stones.stoneofblink'),
    'cripple':('actors.buffs.cripple',),
    'lost_inventory':('actors.buffs.lostinventory',),
    'strength_potion':('items.potions.potionofstrength',),
    'upgrade_scroll':('items.scrolls.scrollofupgrade',),
    'unknown':('items.scrolls.scrollofidentify',),
    'pharmacophobia':('items.potions.potionofhealing',),
    'hungry':('actors.buffs.hunger','items.food.food'),
    'starving':('actors.buffs.hunger','items.food.food'),
}


BOSS_REFERENCE_IDS = frozenset('actors.mobs.' + name for name in
    ('goo', 'tengu', 'dm300', 'dwarfking', 'yogdzewa', 'pylon'))


def boss_context(snapshot, identity):
    """Only import a confirmed public challenge for an explicit current reference."""
    data = {} if snapshot.get('error') else snapshot.get('data') or {}
    mask = data.get('challenges_mask')
    if (identity in BOSS_REFERENCE_IDS and data.get('challenges_known') is True
            and type(mask) is int and 0 <= mask <= 511):
        return {'stronger_bosses': int(bool(mask & 256))}
    return {}


def public_context(snapshot):
    data = {} if snapshot.get('error') else snapshot.get('data') or {}
    hero = data.get('hero',{})
    context = {key:value for key,value in {'hp':hero.get('hp'),'max_hp':hero.get('ht'),
            'hero_level':hero.get('level'),'strength':hero.get('strength'),'depth':data.get('depth')}.items()
            if value is not None}
    strength = data.get('character_scene', {}).get('strength', {})
    if strength.get('usable') is True:
        context['strength'] = strength['effective']
    barriers = [buff for buff in data.get('buffs',[]) if buff.get('kind') == 'Barrier']
    if len(barriers) == 1 and type(barriers[0].get('current_shield')) is int:
        context['current_shield'] = barriers[0]['current_shield']
    elif not barriers and data.get('buffs_known') is True and hero.get('build', {}).get('state') == 'known':
        context['current_shield'] = 0
    return context


def source(snapshot):
    return {'mode':snapshot['settings']['mode'],'snapshot_at':snapshot.get('modified') or None,
            'slot':snapshot.get('active_slot'), 'stale':bool(snapshot.get('stale')),
            'label':'手动填写' if snapshot['settings']['mode']=='manual' else '旧快照记录' if snapshot.get('stale') else '最近保存的记录'}


def healing_context(buff):
    """Use only validated public Healing conditions; absence is never an example."""
    from .engine import public_healing
    valid = public_healing(buff, 1)
    fields = {'left':'power', 'percent':'healing_percent', 'flat':'healing_flat', 'vial_level':'vial'}
    return {target:valid[key]*100 if key == 'percent' else valid[key]
            for key,target in fields.items() if key in valid}


def dot_context(buff):
    """Already projected display values; do not inspect the raw saved damage/left."""
    fields = buff.get('public_dot', {})
    if buff.get('reference_id') == 'items.armor.glyphs.viscosity$defereddamage':
        value = fields.get('damage')
        return {'damage': value} if type(value) is int and 0 <= value <= 100000 else {}
    if buff.get('reference_id') != 'actors.buffs.corrosion':
        return {}
    result = {'corrosion_public': 1}
    value = fields.get('power')
    if type(value) is int and 0 <= value <= 10000:
        result['power'] = value
    value = fields.get('remaining_turns')
    if type(value) in (int, float) and 0 <= value <= 1000:
        result['remaining_turns'] = value
    return result


def dot_origins(fields):
    labels = {'damage': '游戏公开的当前延缓池（整数）', 'power': '游戏公开的当前酸蚀强度（取整）',
              'remaining_turns': '游戏公开的酸蚀剩余时长（最多两位小数）',
              'corrosion_public': '公开显示精度范围；隐藏小数未带入'}
    return {key: labels[key] for key in fields}


def healing_comparison(buff, hp, maximum, vial):
    from .game_math import healing_pool_with_vial, potion_healing_pool
    from .values import heal_schedule, metric
    existing = healing_context(buff)
    new_pool = healing_pool_with_vial(potion_healing_pool(maximum), vial)
    merged = {'power':max(existing['power'], new_pool),
              'healing_percent':max(existing['healing_percent'], 25),
              'healing_flat':max(existing['healing_flat'], 0), 'vial':vial}
    scenarios = []
    for label, params in (('等待当前治疗', existing), ('再次喝已知治疗药剂', merged)):
        pool, rows = heal_schedule(params['power'], hp, maximum, params['vial'],
                                   params['healing_percent']/100, params['healing_flat'], apply_vial=False)
        scenarios.append({'label':label, 'params':params, 'pool':pool,
                          'next_heal':rows[0][1] if rows else 0,
                          'first_actual':rows[0][2] if rows else 0,
                          'actual_heal':sum(row[2] for row in rows),
                          'final_hp':rows[-1][3] if rows else hp, 'ticks':len(rows), 'schedule':rows})
    wait, drink = scenarios
    marginal = drink['actual_heal'] - wait['actual_heal']
    values = []
    for row in scenarios:
        for label, key, unit in (('下一次治疗池消耗','next_heal','HP'), ('首次实际恢复','first_actual','HP'),
                                 ('未来实际恢复','actual_heal','HP'), ('最终生命','final_hp','HP'), ('治疗池耗尽','ticks','回合')):
            values.append(metric(row['label']+' · '+label, row[key], unit))
    values.append(metric('再次喝药的额外实际恢复', marginal, 'HP'))
    note = (f"等待：首次实际恢复 {wait['first_actual']} HP，未来恢复 {wait['actual_heal']} HP，最终生命 {wait['final_hp']}/{maximum}，{wait['ticks']} 回合耗尽；"
            f"再喝：首次实际恢复 {drink['first_actual']} HP，未来恢复 {drink['actual_heal']} HP，最终生命 {drink['final_hp']}/{maximum}，{drink['ticks']} 回合耗尽；额外恢复 {marginal} HP。"
            '治疗池、百分比和固定量分别取较大值，不相加；限速由新药剂的试管条件重新设置。药剂还会清除中毒、残废、虚弱、易伤、流血、失明、困倦、迟缓与眩晕。'
            '以上假设期间不再受伤；回合数是治疗更新次数，不预测敌方伤害、行动顺序或安全等待时间。')
    return {'scenarios':scenarios, 'marginal_heal':marginal}, values, note


def context_actions(session,snapshot):
    provenance = source(snapshot)
    stamp = [snapshot.get('started'), snapshot['settings'].get('save_root'),
             snapshot['settings']['mode'], snapshot.get('active_slot'),
             snapshot.get('revision'), snapshot.get('modified')]
    data = snapshot.get('data')
    if not data or snapshot.get('error'):
        return {'state':'no-current-state','source':provenance,'risks':[],'options':[],
                'message':'可先查资料和试算；当前角色与资源尚未确认'}
    hero = data['hero']
    buffs = {buff['kind'] for buff in data.get('buffs',[])}
    blocked = bool(buffs & {'Paralysis','TimeStasis','Frost','MagicalSleep'})
    entries = {entry['id']:entry for entry in session.catalog.entries}
    common_params = public_context(snapshot)
    risks = []
    known_available = [item for item in data.get('items',[]) if item.get('known') and item.get('available') is True]
    for tip in data.get('tips',[]):
        identities = RISK_REFERENCES.get(tip['id'],())
        if tip['id'].startswith('curse_'):
            identities = ('items.scrolls.scrollofremovecurse',)
        elif tip['id'] in ('strength_主武器', 'strength_副武器', 'strength_护甲'):
            place = tip['id'].split('_',1)[1]
            identities = tuple(item['key'] for item in known_available if item['location']==place)
        elif tip['id']=='paralysis':
            identities = tuple('actors.buffs.'+kind.lower() for kind in sorted(buffs & {'Paralysis','TimeStasis','Frost','MagicalSleep'}))
        elif tip['id']=='boss_next':
            boss = {4:'goo',9:'tengu',14:'dm300',19:'dwarfking',24:'yogdzewa'}.get(data['depth'])
            identities = ('actors.mobs.'+boss,) if boss else ()
        if tip['id']=='dot':
            present = {buff.get('reference_id') or 'actors.buffs.' + buff['kind'].lower()
                       for buff in data.get('buffs', [])}
            identities = tuple(entry for entry in identities if entry in present)
        references = [{'entry':entry,'name':entries[entry]['name'],'params':dict(common_params),
                       'source':provenance,'stamp':stamp,
                       'level_origin':'example',
                       'source_label':'资料参考 · 实际资源与行动条件请另行核对'} for entry in identities if entry in entries]
        for reference in references:
            reference['params'].update(boss_context(snapshot, reference['entry']))
            if reference['entry'] == 'actors.buffs.healing':
                active = [buff for buff in data.get('buffs', []) if buff.get('kind') == 'Healing']
                if len(active) == 1:
                    reference['params'].update(healing_context(active[0]))
            active = [buff for buff in data.get('buffs', []) if buff.get('reference_id') == reference['entry']]
            if len(active) == 1:
                fields = dot_context(active[0])
                reference['params'].update(fields)
                reference['field_origins'] = dot_origins(fields)
                if fields:
                    reference['source_label'] = provenance['label'] + ' · 游戏公开状态条件'
        if tip['id'] in ('strength_主武器', 'strength_副武器', 'strength_护甲'):
            for reference in references:
                item=next(item for item in known_available if item['key']==reference['entry'] and item['location']==tip['id'].split('_',1)[1])
                if item.get('level') is not None:reference['params']['level']=item['level']
                if item.get('tier') is not None:reference['params']['tier']=item['tier']
                reference['level_origin']='known' if item.get('level') is not None else 'unknown'
                reference['source_label']='已知装备记录；总力量与实际生效条件仍需按游戏核对'
        risks.append({'id':tip['id'],'title':tip['title'],'references':references})
    grouped = {}
    for item in known_available:
        if item['kind'] not in RESOURCES:
            continue
        kind = item['kind']
        fruit = item.get('alchemy_state', {}) if kind == 'Blandfruit' else {}
        group = (kind, fruit.get('cooked', 'unknown'), fruit.get('potion_id')) if kind == 'Blandfruit' else kind
        if group in grouped:
            grouped[group]['quantity'] += item['quantity']
            if kind=='Waterskin':
                grouped[group]['params'].pop('dew_volume',None)
                grouped[group]['calculation_missing']='记录中有多个水袋，请核对要使用的水袋露珠量、天赋与屏障后计算'
            continue
        purpose,entry = RESOURCES[kind]
        if entry not in entries:
            continue
        option = {'entry':entry,'name':item['name'],'quantity':item['quantity'], 'purpose':purpose,
                  'source':provenance,'stamp':stamp,'params':dict(common_params),'values':[],
                  'restriction':'生命值为0；普通行动建议暂停，先核对复活或狂暴状态' if hero['hp']<=0 else
                                '当前状态限制主动行动；解除后再核对是否能使用' if blocked else '',
                  'calculation_missing':'', 'note':'所记资源需按当前游戏画面核对；资料入口不会替你操作游戏'}
        if entry.startswith('items.scrolls.'):
            unreadable = '、'.join(label for buff, label in (('Blindness', '失明'), ('MagicImmune', '魔法免疫')) if buff in buffs)
            if unreadable:
                option['restriction'] += ('；' if option['restriction'] else '') + unreadable + '期间无法阅读卷轴'
        if kind == 'Blandfruit':
            option['fruit_state'] = dict(fruit)
            option['related'] = item.get('related', [])
        if kind in ('PotionOfHealing','Waterskin'):
            vials = [item for item in data.get('items',[]) if item.get('kind')=='VialOfBlood']
            if not vials:
                option['params']['vial'] = -1
            elif len(vials)==1 and vials[0].get('known') and vials[0].get('available') and vials[0].get('level_known') and type(vials[0].get('level')) is int and -1<=vials[0]['level']<=3:
                option['params']['vial'] = vials[0]['level']
            else:
                option['calculation_missing'] = '凝血试管等级或可用性未确认，请核对后计算'
            if kind=='PotionOfHealing':
                if '药水恐惧' in data.get('challenges',[]):
                    option['restriction']+=('；' if option['restriction'] else '')+'药水恐惧挑战：此药剂不恢复生命，改为中毒'
                if any(type(hero[key]) is not int for key in ('level', 'hp', 'ht')) or not 1<=hero['level']<=30 or not 0<=hero['hp']<=hero['ht']<=10000:
                    option['calculation_missing']='当前角色数值超出已核对的计算范围，请在游戏中核对'
                if data.get('compatibility_warning'):
                    option['calculation_missing']='存档与资料版本不同，先核对版本；不把参考治疗量当作此局确认结果'
                if provenance['mode'] == 'save' and (type(data.get('version')) is not int or data['version'] != session.catalog.data['version_code']):
                    option['calculation_missing']='存档版本未确认或与资料不同，请核对版本后计算'
                if data.get('challenges_known') is not True:
                    option['calculation_missing']='挑战条件未确认，请核对药水恐惧等挑战后计算'
                healing_buffs = [buff for buff in data.get('buffs', []) if buff.get('kind') == 'Healing']
                if healing_buffs and (len(healing_buffs) != 1 or len(healing_context(healing_buffs[0])) != 4):
                    option['calculation_missing']='已有治疗状态的剩余治疗池、百分比、固定量或试管限速未确认，请补全后比较'
                if not option['restriction'] and not option['calculation_missing']:
                    if healing_buffs:
                        option['comparison'], option['values'], option['note'] = healing_comparison(healing_buffs[0], hero['hp'], hero['ht'], option['params']['vial'])
                    else:
                        result=session.values.detail(entry,option['params'])
                        option['values']=[row for block in result['blocks'] for row in block.get('values',[])
                                          if row['label'] in ('首次恢复','最终实际恢复','治疗池耗尽')]
                        option['note']='逐次恢复，首次恢复与最终总量不同；表中假设期间不再受伤，不保证实际行动时机或安全'
            else:
                from .public_skills import skill_context
                specific = skill_context(snapshot, entry)
                option['params']={key:value for key,value in option['params'].items() if key in ('hp','max_hp','vial','current_shield')}
                option['params'].update(specific.get('params', {}))
                option['field_origins']=specific.get('field_origins', {})
                if type(item.get('volume')) is int:option['params']['dew_volume']=item['volume']
                missing = [label for key,label in [('vial','凝血试管'),('dew_volume','露珠量'),('shielding_dew','护盾露珠天赋'),('current_shield','当前屏障')]
                           if key not in option['params']]
                option['calculation_missing']=('、'.join(missing)+'未确认；补全后计算，未确认参数仍是示例') if missing else ''
                if not option['restriction'] and not missing:
                    details=session.values.detail(entry,option['params'])
                    option['healing_timing']=details['blocks'][0]['healing_timing']
                    option['values']=[row for block in details['blocks'] for row in block.get('values',[]) if row['label'] in ('本次消耗露珠','饮用后剩余露珠','首次恢复','最终实际恢复','实际新增屏障')]
                option['note']='凝血试管可能让多滴露珠逐次恢复；回血与护盾按实际分支分配'
        if kind in FOODS:
            add_food_context(session, data, kind, entry, option, known_available)
        grouped[group]=option
    order = list(RESOURCES)
    options = sorted(grouped.values(),key=lambda row:(order.index(next(kind for kind,value in RESOURCES.items() if value[1]==row['entry'])), row.get('fruit_state', {}).get('cooked', ''), row.get('fruit_state', {}).get('potion_id') or ''))
    return {'state':'manual' if provenance['mode']=='manual' else 'saved-stale' if provenance['stale'] else 'saved',
            'source':provenance, 'risks':risks,'options':options,
            'message':'核对当前可用资源，再查看条件与具体数值。旧快照和手动填写不会自动成为此刻确认信息。'}


def explain_comparison(result):
    from .values_investment import metric_raw, phase_changes
    explanations, current_deficits = [], []
    for marker, choice in zip(('A', 'B'), result['choices']):
        current, upgraded = choice['current_metrics'], choice['upgraded_metrics']
        deficit = metric_raw(current, 'strength_deficit')
        current_deficits.append(deficit)
        branches = choice.get('upgrade_branches') or [{'metric_rows': upgraded}]
        outcomes = [branch['metric_rows'] for branch in branches]
        deficits = [metric_raw(rows, 'strength_deficit') for rows in outcomes]
        needs = [metric_raw(rows, 'strength_requirement') for rows in outcomes]
        requirement = metric_raw(current, 'strength_requirement')
        least, most = (min(deficits), max(deficits)) if None not in deficits else (None, None)
        strength = ('当前力量缺口尚未确认。' if deficit is None else
                    f'按所填有效力量，目前差 {deficit} 点。' if deficit else '按所填有效力量，当前达到力量需求。')
        if deficit is None or least is None or requirement is None or None in needs:
            threshold = '升级后的力量门槛尚未确认。'
        elif deficit and not most:
            threshold = '升级一次的所有可达结果均可跨过力量门槛。'
        elif not deficit and most:
            threshold = f'升级一次可能使力量需求升高，部分结果会出现 {most} 点力量缺口。'
        elif deficit and not least:
            threshold = f'升级一次的部分结果可跨过力量门槛，其他结果仍差 {most} 点；不能保证跨过门槛。'
        elif least != most:
            threshold = f'升级一次后力量缺口为 {least}–{most} 点，取决于实际结果；仍需核对惩罚。'
        elif most < deficit:
            threshold = f'升级一次后力量缺口降到 {most} 点，仍需核对惩罚。'
        elif most > deficit:
            threshold = f'升级一次后力量缺口增至 {most} 点，仍需核对惩罚。'
        elif all(requirement == need for need in needs):
            threshold = '升级一次不会降低力量需求。'
        elif len(set(needs)) > 1:
            threshold = '升级后的力量需求取决于实际结果，不能保证降低；具体分支见下列数值。'
        else:
            threshold = '升级一次降低力量需求；具体增益见下列变化。'
        after = {row['id']: row for row in upgraded if 'id' in row}
        effects = [f"{row['label']} {row['value']} → {after[row['id']]['value']}" for row in current
                   if row.get('id') in ('accuracy_multiplier', 'attack_delay', 'move_speed_multiplier', 'armor_evasion_multiplier')
                   and row['id'] in after]
        gains = [row for row in phase_changes(current, upgraded)
                 if row['raw'][0] != row['raw'][1] or row['before'] != row['after']]
        timing = '；'.join(effects)
        if any(any(row.get('raw') != after[row['id']].get('raw') for row in rows if row.get('id') in after)
               for rows in outcomes):
            timing = '以下变化仅按' + branches[0]['condition'] + '：' + timing
        explanations.append({'choice':marker,'name':choice['name'],'summary':strength+threshold,
                             'timing_and_accuracy':timing,'upgrade_changes':gains})
    deficit_a, deficit_b = current_deficits
    tradeoff='两件均达到所填力量需求；请结合伤害范围、防御、耗时和实际特殊效果取舍。'
    if None in current_deficits:
        tradeoff = '力量缺口尚未确认，请先核对总力量与装备需求。'
    elif deficit_a!=deficit_b:
        tradeoff=f"{'A' if deficit_a<deficit_b else 'B'} 的当前力量缺口较小；力量不足会改变命中、耗时或防御，不能只比较基础伤害。"
    elif deficit_a:
        tradeoff='两件都有力量缺口；先核对总力量，再比较命中、速度与防御的惩罚。'
    return {'choices':explanations,'tradeoff':tradeoff,
            'boundary':'这是所填基础条件的取舍说明，不是最终伤害或绝对推荐。未知等级、敌方防御、戒指、天赋和临时状态需要另行核对。'}


def add_food_context(session, data, kind, entry, option, known_available):
    """Link only known carried foods; displayed values remain conditional base references."""
    from .values import metric
    if kind == 'Blandfruit':
        state = option.get('fruit_state', {})
        cooked = state.get('cooked', 'unknown')
        if cooked != 'cooked':
            raw = cooked == 'raw'
            option['name'] += '（未烹煮）' if raw else '（烹煮状态未确认）'
            option['purpose'] = '核对烹煮' if raw else '核对果实状态'
            option['values'] = []
            message = '未烹煮，不能直接进食；可与种子一起烹煮' if raw else '烹煮效果未确认，不能给出此果实的进食数值'
            option['restriction'] += ('；' if option['restriction'] else '') + message
            option['calculation_missing'] = '资料中的450点饱食和3回合仅为烹煮后进食的基础参考，不适用于当前未确认可食用的果实'
            option['note'] = message + '。先核对烹煮状态；原始果实和不同药剂果实不合并计数。'
            return
        potion = state.get('potion_id', '').rsplit('.', 1)[-1]
        throwing = potion in ('potionoffrost', 'potionofliquidflame', 'potionoftoxicgas', 'potionofparalyticgas')
        choice = potion in ('potionoflevitation', 'potionofpurity')
        option['purpose'] = '核对投掷或进食' if throwing else '核对使用方式' if choice else '核对进食与药剂效果'
        if throwing:
            option['restriction'] += ('；' if option['restriction'] else '') + '该果实默认投掷；主动进食仍会把对应有害药剂效果施加给英雄'
        if potion == 'potionofhealing' and '药水恐惧' in data.get('challenges', []):
            option['restriction'] += ('；' if option['restriction'] else '') + '药水恐惧挑战：治疗果实的药剂效果不恢复生命，改为中毒'
    details = session.values.detail(entry)
    cells = {row['id']: row for block in details['blocks'] for row in block.get('values', ()) if 'id' in row}
    option['values'] = [dict(cells[key]) for key in ('nutrition', 'eat_delay') if key in cells]
    option['note'] = '普通进食基础耗时3回合，相关进食天赋可能缩短至1回合；进食期间敌人仍会行动。先处理眼前威胁，再核对食物。'
    if kind == 'Pasty':
        option['note'] += '馅饼节庆外观可能改变单次饱食量与附加效果，此处450点为普通馅饼参考。'
    elif kind == 'MeatPie':
        option['note'] += '肉馅饼还会赋予饱腹状态；900点为基础恢复，不表示可超出普通饱食上限。'
    elif kind == 'MysteryMeat':
        option['note'] += '生肉可能附带负面状态；可先核对烹饪方式。'
    elif kind == 'Blandfruit':
        option['note'] += '已确认烹煮药剂种类；进食还会对英雄施加对应药剂效果，不能只当普通口粮。'
        if choice:
            option['note'] += '该果实默认选择使用方式；进食与投掷效果分别核对。'
        elif throwing:
            option['note'] += '以下饱食和耗时仅适用于主动进食，不表示应当吃下，也不是投掷数值。'
    elif kind in ('FrozenCarpaccio','PhantomMeat'):
        option['note'] += '实际效果还取决于烹饪/冷冻/灵肉等特殊分支，请核对该物品说明。'
    amount = cells.get('nutrition', {}).get('raw')
    if amount is None:
        option['calculation_missing'] = '此食物没有已核对的固定饱食量；请查独立说明。'
        return
    modifiers = []
    if '饥饿游戏' in data.get('challenges',[]):
        amount /= 3
        modifiers.append('饥饿游戏')
        option['values'].append(metric('饥饿游戏基础饱食恢复',amount,'点','食物基础值除以3；仍需核对丰饶之角与节庆等修正'))
    horns = [item for item in known_available if item.get('kind') == 'HornOfPlenty' and item.get('location') in ('神器', '饰品')]
    if len(horns)==1 and horns[0].get('cursed') is True:
        amount *= .67
        modifiers.append('已知诅咒丰饶之角')
        option['values'].append(metric('已知诅咒丰饶之角下的参考恢复',amount,'点','按已知装备记录再乘0.67；请核对该局实际生效状态'))
    elif horns and any(item.get('cursed') is None for item in horns):
        option['calculation_missing'] = '丰饶之角诅咒状态未确认；不能把基础恢复当作此局确定结果。'
    if not option.get('calculation_missing'):
        limits = {'Pasty': '节庆外观可能改变饱食量与效果', 'MeatPie': '还会赋予饱腹；不超过普通饱食上限',
                  'MysteryMeat': '生肉可能附带负面状态', 'Blandfruit': '还会对英雄施加烹煮药剂效果',
                  'FrozenCarpaccio': '冷冻附加效果另计', 'PhantomMeat': '灵肉特殊效果另计'}
        note = '；'.join([*modifiers, *([limits[kind]] if kind in limits else []), '非即时回血；进食时敌人仍会行动'])
        primary = [metric('每份参考饱食', amount, '点')]
        if 'eat_delay' in cells:
            primary.append({**cells['eat_delay'], 'label': '基础进食耗时', 'condition': '进食天赋可能缩短至1回合'})
        option['food_reference'] = {'title': '捕获条件下的进食参考', 'primary_values': primary, 'summary_note': note}
    hunger = data['hero'].get('hunger')
    if isinstance(hunger,(int,float)) and not isinstance(hunger,bool) and kind not in ('Pasty','Blandfruit'):
        option['values'].append(metric('进食后饥饿值参考',max(0,hunger-amount),'点',
            '仅扣本次基础食物恢复；未计进食期间饥饿增长、天赋、特殊状态与未确认修正，不保证即时解除危险'))
    option['note'] += ('果实药剂效果及挑战另行判断；' if kind == 'Blandfruit' else '药水恐惧不把普通食物变成治疗药剂；') + '食物饱食恢复不等于即时回血。诅咒丰饶之角会降低恢复，未确认的状态需在游戏中核对。'
    if 'food_reference' in option:
        option['food_reference']['values'] = [dict(row) for row in option['values']]
