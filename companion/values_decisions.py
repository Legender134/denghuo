"""Reviewed operation risks and equipment comparisons for players.

Missile/upgrade rules derived from SPD 4.0.2, GPL-3.0-or-later,
commit 57a4e06a4caf162446d1c28caa7983f0493fecf0.
Oleg Dolya 2012-2015; Evan Debenham 2014-2026.
"""
import math
from .game_math import augmented_damage
from .public_source_data import MISSILE_PUBLIC_TYPES

DEFENSIVE_WEAPONS={'roundshield':(3,4,1),'greatshield':(5,6,2),
                   'quarterstaff':(2,2,0),'katana':(4,3,0),'rapier':(1,1,0)}
CLASS_ARMORS={'warriorarmor','magearmor','roguearmor','huntressarmor','duelistarmor','clericarmor'}


def armor_ranges(tier, level, augment='NONE'):
    defense={'NONE':0,'EVASION':-1,'DEFENSE':1}[augment]*(2+level)
    maximum=tier*(2+level)+defense
    if level>maximum: maximum=(level-maximum+1)//2
    minimum=level-maximum if level>=maximum else level
    return minimum,maximum,1+tier+level+defense

def passive_defense(identity, level):
    _,base,scaling=DEFENSIVE_WEAPONS.get(identity.rsplit('.',1)[-1],(0,0,0))
    return base+level*scaling
def upgrade_risk(level, hardened=False):
    threshold = 6 if hardened else 4
    return 0 if level < threshold else min(100, 10 * 2 ** (level - threshold))


def add_operation_values(identity, p, result, requested):
    from .values import block, metric, table
    if identity == 'items.scrolls.scrollofupgrade':
        requested.add('level')
        level = p['level']
        risk = block(f'从 {level:+d} 升到 {level+1:+d} 的风险', [
            metric('普通附魔 / 刻印消失', upgrade_risk(level), '%', '普通近战/投掷武器的正常附魔或护甲正常刻印，且未硬化'),
            metric('硬化保护消失', upgrade_risk(level, True), '%', '近战/投掷武器或护甲已硬化且有附魔或刻印，包括诅咒效果；本次保留效果，只判定硬化保护'),
            metric('无附魔 / 刻印时硬化保护消失', 0, '%', '无附魔或刻印的硬化装备，升级不会触发损失判定'),
            metric('诅咒附魔 / 刻印移除', 100/3, '%', '近战/投掷武器或护甲有诅咒附魔或刻印且未硬化；硬化时不进入此分支'),
            metric('装备绑定诅咒解除', 100, '%', '仅普通近战武器与护甲；不等于保证移除诅咒附魔或刻印，不适用于法杖、戒指或投掷武器'),
            metric('法杖 / 戒指诅咒解除', 100/3, '%', '原本被诅咒的法杖或戒指；一次升级仅三分之一机会解除'),
            metric('投掷武器绑定诅咒解除', 100/3, '%', '原本被诅咒，带诅咒附魔且未硬化；仅移除该附魔时同时解除，附魔保留则绑定诅咒保留'),
            metric('硬化诅咒投掷武器解咒', 0, '%', '原本被诅咒且带硬化诅咒附魔；本次只判定硬化损失，即使硬化消失仍保留附魔与绑定诅咒'),
            metric('无诅咒附魔投掷武器解咒', 100, '%', '原本被诅咒但没有诅咒附魔；普通升级解除绑定诅咒'),
        ], '等级填写升级前的装备等级。普通、硬化、诅咒三种分支分别判断，不把概率相加。护甲刻印的普通概率按无蜕变刻印转移天赋计算。')
        risk['primary_values'] = [
            {**risk['values'][0], 'condition': '未硬化的普通附魔／刻印；护甲按无刻印转移天赋'},
            {**risk['values'][1], 'condition': '已硬化且有附魔／刻印（含诅咒）；本次保留效果'},
        ]
        risk['summary_note'] = f'{level:+d} → {level+1:+d}。两种条件分别判断；无附魔／刻印时硬化损失为 0%。'
        result.append(risk)
        result.append(table('普通附魔与硬化风险对照', ['升级前等级', '普通附魔 / 刻印消失%', '硬化保护消失%'],
                            [[f'+{n}', upgrade_risk(n), upgrade_risk(n, True)] for n in range(11)],
                            '损失概率仅用于已有附魔或刻印的装备；无附魔/刻印的硬化装备为0%。使用注魔菱晶升级时保留附魔、刻印与诅咒，和升级卷轴不同。'))
        result.append(table('非战士蜕变获得刻印转移：普通护甲刻印消失概率',
                            ['升级前等级', '天赋0点%', '天赋1点%', '天赋2点%'],
                            [[f'+{n}', upgrade_risk(n), upgrade_risk(n) if n >= 6 else 0,
                              upgrade_risk(n) if n >= 7 else 0] for n in range(4, 9)],
                            '只影响普通护甲刻印分支；战士本职天赋、硬化和诅咒分支不套用此表。'))
    elif identity == 'actors.buffs.combo':
        result.append(block('连击保持时间', [metric('每次命中后的最低保持时间', 5, '回合'),
            metric('击杀后基础保持时间', 15, '回合')],
            '倒计时归零时断连；命中不会缩短已有的更长计时。腐化后满血的目标也触发击杀分支。'))
        result.append(table('连斩天赋：击杀后的保持时间', ['天赋点数', '保持回合'], [[n, 15+15*n] for n in range(4)]))
        result.append(table('不动如山生效期间的倒计时', ['天赋点数', '每过1回合减少', '5回合计时可保持'],
                            [[0, 1, 5], [1, .5, 10], [2, .25, 20], [3, 0, '原地生效期间暂停']],
                            '需已触发不动如山并留在原地；移动后恢复正常倒计时。'))
    elif identity == 'items.stones.stoneofaugmentation':
        result.append(table('武器强化对照', ['强化', '基础伤害倍率', '攻击耗时倍率'],
                            [['无', 1, 1], ['速度', .7, 2/3], ['伤害', 1.5, 5/3]],
                            '伤害按游戏取整；额外力量伤害与其他效果需单独计算。护甲强化的效果受阶数与等级影响。'))
        requested.add('level')
        level=p['level']
        result.append(table(f'护甲 +{level} 强化的数值变化', ['强化','闪避值加减','减伤上限加减'],
            [['无',0,0],['闪避',2*(2+level),-(2+level)],['防御',-2*(2+level),2+level]],
            '闪避加减在力量不足的惩罚后计入；减伤范围重新按护甲阶数计算，不能只把该数字加到范围两端。'))
    if identity.startswith('items.weapon.melee.') and passive_defense(identity, p['level']):
        requested.update(('level','strength'))
        tier=DEFENSIVE_WEAPONS[identity.rsplit('.',1)[-1]][0]
        from .engine import strength_requirement
        need=strength_requirement(tier,p['level'])
        result.append(block('武器自身的防御',[
            metric('额外减伤基础范围',f'0–{passive_defense(identity,p["level"])}','HP'),
            metric('按所填力量的额外减伤',f'0–{max(0,passive_defense(identity,p["level"])-2*max(0,need-p["strength"]))}','HP')],
            '普通持武器状态；不含精通药剂、拳击架势、天赋与其他修正。力量不足会降低防御。'))


def base_equipment_rows(values, identity, level, tier=3):
    detail = values.detail(identity, {'level': level, 'tier': tier})
    keys = (('armor_defense', 'faith_defense', 'strength_requirement') if identity.startswith('items.armor.') else
            ('damage_min', 'damage_max', 'strength_requirement', 'accuracy_multiplier', 'attack_delay', 'attack_reach'))
    cells = {row['id']: row for section in detail['blocks'] for row in section.get('values', ())
             if row.get('id') in keys}
    return [cells[key] for key in keys if key in cells]


def equipment_metrics(values, identity, level, tier=3):
    return {cell['label']: cell['value'] for cell in base_equipment_rows(values, identity, level, tier)}


def missile_metrics(values, identity, level, mastery='0', augment='NONE', strength=14, level_known=None, starting_level=None):
    """Ordinary single-hit references; world/proc conditions remain separate."""
    from .engine import missile_strength_requirement
    from .values import equipment_metric, metric
    tier = MISSILE_PUBLIC_TYPES[identity][0]
    owner = values.identity(next(e for e in values.catalog.entries if e['id']==identity))
    damage_factor = {'NONE':1,'SPEED':.7,'DAMAGE':1.5}[augment]
    delay_factor = {'NONE':1,'SPEED':2/3,'DAMAGE':5/3}[augment]
    need = missile_strength_requirement(tier,level,mastery=='1')
    deficit = max(0,need-strength)
    damage = [augmented_damage(max(0,values.rules.calculate(owner,name,[level],level)),damage_factor) for name in ('min','max')]
    if level_known=='1':
        assumptions = ('；当前等级已在游戏中确认' if starting_level is None or level==starting_level else
                       '；以已知当前等级为起点的升级试算，未实际升级')
    else:
        assumptions = '；手填等级假设，未确认游戏鉴定' if level_known=='0' else '；所填等级参考'
    base = '按所填力量、精通与强化；未计神射之戒、附魔、临时等级、天赋、目标防御或抗性'+assumptions
    accuracy = '已计力量不足时每缺1点除以1.5；这是内部命中倍率，不是最终命中概率；未计诅咒等额外修正'
    delay = '已计强化与力量不足时每缺1点乘1.2；未计狂怒之戒、剑舞等攻速效果'
    readiness = '；手里剑快速投掷冷却标记存在时' if identity.endswith('.shuriken') else ''
    rows = [equipment_metric('damage_min',damage[0],base+'；普通直接命中，特殊触发另列'),
        equipment_metric('damage_max',damage[1],base+'；普通直接命中，特殊触发另列'),
        equipment_metric('strength_requirement',need,'同阶普通力量需求减1；精通再减2'+assumptions),
        equipment_metric('strength_deficit',deficit,'按所填有效力量'+assumptions),
        equipment_metric('extra_strength_damage',(0, max(0, strength-need)),'超出需求的力量单独随机追加，不乘基础伤害强化倍率'+assumptions),
        equipment_metric('adjacent_accuracy',.5/1.5**deficit,'目标相邻且贴身投掷天赋0点；'+accuracy),
        equipment_metric('ranged_accuracy',1.5/1.5**deficit,'目标非相邻；'+accuracy),
        metric('贴身投掷天赋命中分支','按点数核对','倍','目标相邻时，基础倍率为0.5+0.25×贴身投掷天赋点数，再应用力量不足惩罚；当前点数未填写，不推断实际生效值'),
        equipment_metric('target_throw_delay',delay_factor*1.2**deficit,'投向其他角色'+readiness+'；'+delay)]
    if identity.endswith('.forcecube'):
        rows.extend([equipment_metric('nonpit_throw_delay',delay_factor*1.2**deficit,'震爆方石落点无角色且不是坑；'+delay),
                     equipment_metric('pit_throw_delay',1,'落点为无角色的坑；使用物品基础投掷时间')])
    else:
        rows.append(equipment_metric('empty_throw_delay',1,'落点无其他角色'+readiness+'；使用物品基础投掷时间，不套用武器强化或力量耗时惩罚'))
    if identity.endswith('.shuriken'):
        rows.append(equipment_metric('ready_throw_delay',0,'手里剑快速投掷冷却标记不存在时；目标与空格投掷均瞬发。未读取当前标记，不能据此确认当前已就绪'))
    if identity.endswith('.heavyboomerang'):
        rows.append(equipment_metric('return_accuracy',1.5/1.5**deficit,'重型回旋镖实际回旋攻击时，与相邻性无关；'+accuracy+'；回旋目标、地点与时机未确认，不保证再次命中'))
    special = {'bolas':'套索附带残废单独触发，未折算为直接伤害',
        'fishingspear':'捕鱼矛对食人鱼的伤害至少为目标当前生命的一半；目标未填写，未并入基础伤害',
        'forcecube':'震爆方石分别攻击落点和周围八格的角色，可能击中英雄；未保证命中数量或群体总伤害',
        'kunai':'苦无偷袭会把基础随机下限向上限推进60%并取整，再应用强化和力量追加；当前未按偷袭计算',
        'throwingknife':'飞刀偷袭会把基础随机下限向上限推进75%并取整，再应用强化和力量追加；当前未按偷袭计算',
        'tomahawk':'飞斧流血单独随机取值并应用强化；未合并为直接伤害或保证总扣血',
        'throwingclub':'飞棍拾取耗时0，和投掷耗时不同',
        'throwinghammer':'飞锤拾取耗时0，和投掷耗时不同'}
    tail=identity.rsplit('.',1)[-1]
    if tail in special:rows.append(metric('特殊效果边界','另行核对','',special[tail]))
    rows.append(metric('升级与耐久边界','整组升级','', '普通升级恢复整组耐久并重置数量；未读取精确耐久、当前可安全投掷次数或实时状态。诅咒附魔保留时，原有绑定诅咒仍保留'))
    return rows


def physical_metric_rows(values, raw, side, level, strength):
    identity=raw['id_'+side]
    if identity in MISSILE_PUBLIC_TYPES:
        return missile_metrics(values,identity,level,raw['mastery_'+side],raw['augment_'+side],strength,raw['level_known_'+side],raw['level_'+side])
    from .values_investment import structured_physical
    from .combat_context import ordinary_metrics
    return (structured_physical(adjusted_equipment_metrics(values,identity,level,raw['tier_'+side],raw['mastery_'+side],raw['augment_'+side],strength))
            + ordinary_metrics(values,raw,side,level,strength))


def compare_equipment(values, raw):
    from .values_investment import (canonical_comparison, family, compare_conditional, comparison_rows,
        upgrade_path, upgrade_branches, upgrade_pending_rows, attach_upgrade_fields)
    raw = canonical_comparison(values, raw)
    if family(raw['id_a']) in ('wand','ring'):
        return compare_conditional(values, raw)
    choices = []
    for suffix in ('a', 'b'):
        identity = raw.get('id_'+suffix, '')
        entry = next((e for e in values.catalog.entries if e['id'] == identity), None)
        if not entry or not (identity in MISSILE_PUBLIC_TYPES or identity.startswith(('items.weapon.melee.', 'items.armor.'))) or '$' in identity or identity.endswith('.ability'):
            raise ValueError('请选择已核对的普通近战武器、投掷武器或护甲')
        level = bounded_integer(raw.get('level_'+suffix, 0), '比较等级', -100, 99)
        armor_tier=bounded_integer(raw.get('tier_'+suffix,3), '原护甲阶数', 1, 5)

        mastery = raw.get('mastery_'+suffix, '0')
        augment = raw.get('augment_'+suffix, 'NONE')
        armor=identity.startswith('items.armor.')
        if mastery not in ('0', '1') or augment not in (('NONE','EVASION','DEFENSE') if armor else ('NONE','SPEED','DAMAGE')):
            raise ValueError('请核对精通和强化选项')
        from .character_comparison import comparison_strength
        strength = comparison_strength(raw, suffix, level)
        path=upgrade_path(raw,suffix,1)
        current_rows=(upgrade_branches(values,raw,suffix,path[0],0)[0]['metric_rows'] if path is not None else
                      physical_metric_rows(values,raw,suffix,level,strength))
        branches=upgrade_branches(values,raw,suffix,path[1] if path is not None and len(path)>1 else None,1)
        upgraded_rows=branches[0]['metric_rows'] if branches else upgrade_pending_rows()
        current = {row['label']:row['value'] for row in current_rows}
        upgraded = {row['label']:row['value'] for row in upgraded_rows}
        if not current or not upgraded:
            raise ValueError('这件特殊装备尚不能比较；请查看它的独立数值页')
        choice={'id':identity,'name':entry['name'],'level':level,'upgraded_level':branches[0]['level'] if branches else None,
                'current':current,'upgraded':upgraded,'upgrade_risk':upgrade_risk(level),
                'current_metrics':current_rows,'upgraded_metrics':upgraded_rows}
        attach_upgrade_fields(choice,branches,original_infusion=raw.get('infusion_'+suffix,'0'),
                              original_curse=raw.get('curse_'+suffix,'unknown'))
        choices.append(choice)
    if choices[0]['id'].startswith('items.armor.') != choices[1]['id'].startswith('items.armor.'):
        raise ValueError('武器与武器、护甲与护甲分别比较')
    rows = comparison_rows(choices)
    from .decisions import explain_comparison
    result = {'family':family(raw['id_a']), 'params':raw, 'choices': choices, 'rows': rows, 'version': values.catalog.data['version'],
            'notice': '普通攻击与持装备的基础数值，已计所填有效力量、强化和精通；伤害与力量追加分列。减伤已扣力量不足惩罚，护甲闪避加值在惩罚后计入。未合并戒指、天赋、诅咒、偷袭伤害和临时状态；信念护体一行仅在该挑战生效，不能当作最终总效果。未知等级手填试算不代表已鉴定。'}
    if any(choice['upgrade_pending'] for choice in choices):
        result['explanation']={'tradeoff':'当前基础数值按所填显示等级比较；先确认注魔假设，再比较升级收益。',
            'boundary':result['notice'],'choices':[{'choice':side.upper(),'name':choice['name'],
            'summary':'注魔假设未确认，升级条件待计算。' if choice['upgrade_pending'] else '升级结果按所列可达条件参考。',
            'timing_and_accuracy':'','upgrade_changes':[]} for side,choice in zip(('a','b'),choices)]}
    else:result['explanation'] = explain_comparison(result)
    if result['family']=='missile':
        result['notice']='普通投掷武器的单次基础直接伤害，已计所填力量、精通和强化；额外力量伤害单列。相邻、非相邻、空格与特殊耗时均为条件参考，未确认实际位置或快速投掷冷却。未合并除力量来源外的戒指、天赋、附魔、诅咒、偷袭与其他特殊触发；没有推断精确耐久或安全投掷次数。未知等级的手填试算不代表鉴定。'
        result['explanation']['tradeoff']='先核对相邻性、力量缺口与投掷耗时，再比较单次基础伤害和各物品特殊效果；回旋与群体效果不保证额外命中。'
        result['explanation']['boundary']=result['notice']
        for explanation,choice in zip(result['explanation']['choices'],choices):
            explanation['timing_and_accuracy']='；'.join(row['label']+' '+row['value']+row['unit']+'（'+row['condition']+'）' for row in choice['current_metrics'] if row.get('id') in
                ('adjacent_accuracy', 'ranged_accuracy', 'return_accuracy', 'target_throw_delay',
                 'empty_throw_delay', 'nonpit_throw_delay', 'pit_throw_delay', 'ready_throw_delay'))
    result['notice']+=' 注魔仅按明确手填假设；旧方案沿用无注魔的普通等级假设。硬化的当次升级保留诅咒效果，即便本次失去硬化；之后无硬化的卷轴才可能移除效果与注魔。随机分支分别列出，未确认注魔不推算升级。'
    if raw.get('combat_model'):
        result['notice']=result['notice'].replace('未合并戒指、天赋、诅咒、偷袭伤害和临时状态', '基础行未合并戒指、天赋、诅咒、偷袭伤害和临时状态')
        result['notice']+=' 普通近战综合行额外计入所列武力、狂怒、精准戒指条件；未附共享角色时明确按无戒指假设。目标条件均由用户手填，空白保留待确认；不读取隐藏敌人，不据伤害端点推算平均DPS或击杀回合。'
    result['explanation']['boundary']=result['notice']
    if raw.get('planning', '0') == '1':
        result['planning'] = plan_equipment(values, raw, choices)
    elif raw.get('planning', '0') != '0':
        raise ValueError('请明确选择是否启用预算规划')
    from .character_comparison import attach_scenes
    return attach_scenes(result, raw)

def adjusted_equipment_metrics(values, identity, actual_level, armor_tier, mastery, augment, strength):
    stats = {row['id']: row['raw'] for row in base_equipment_rows(values, identity, actual_level, armor_tier)}
    if stats.get('strength_requirement') is None:
        return stats
    need = stats['strength_requirement'] - (2 if mastery == '1' else 0)
    deficit = max(0, need - strength)
    stats.update(strength_requirement=need, strength_deficit=deficit)
    if identity.startswith('items.armor.'):
        tail = identity.rsplit('.', 1)[-1]
        tier = armor_tier if tail in CLASS_ARMORS else next((v for k,v in values.catalog.data['tiers'].items() if k.lower()==tail), None)
        if tier is None:
            raise ValueError('特殊护甲请查看独立数值页')
        low, high, faith = armor_ranges(tier, actual_level, augment)
        stats.update(armor_defense=(max(0, low-2*deficit), max(0, high-2*deficit)),
                     faith_defense=(0, max(0, faith-2*deficit)), armor_evasion_multiplier=1/1.5**deficit,
                     armor_evasion_bonus={'NONE':0, 'EVASION':2, 'DEFENSE':-2}[augment]*(2+actual_level),
                     move_speed_multiplier=1/1.2**deficit)
    else:
        damage_factor = {'NONE': 1, 'SPEED': .7, 'DAMAGE': 1.5}[augment]
        delay_factor = {'NONE': 1, 'SPEED': 2/3, 'DAMAGE': 5/3}[augment]
        for key in ('damage_min', 'damage_max'):
            if key in stats:
                stats[key] = augmented_damage(stats[key], damage_factor)
        if 'attack_delay' in stats:
            stats['attack_delay'] = stats['attack_delay'] * delay_factor * 1.2**deficit
        if 'accuracy_multiplier' in stats:
            stats['accuracy_multiplier'] /= 1.5**deficit
        stats.update(extra_strength_damage=(0, max(0, strength-need)),
                     weapon_defense=(0, max(0, passive_defense(identity,actual_level)-2*deficit)),
                     sneak_allowed='否' if deficit or identity.endswith('.flail') else '是')
    return stats


def bounded_integer(value, label, low, high):
    import re
    if type(value) is int:
        parsed = value
    elif isinstance(value, str) and re.fullmatch(r'[+-]?\d{1,7}', value):
        parsed = int(value)
    else:
        raise ValueError(f'{label}需要是 {low}–{high} 的整数')
    if not low <= parsed <= high:
        raise ValueError(f'{label}需要是 {low}–{high} 的整数')
    return parsed


def plan_equipment(values, raw, choices):
    from .engine import strength_requirement
    from .values_investment import metric_raw, phase_changes, upgrade_path, upgrade_branches, attach_upgrade_fields, displayed_upgrade_level
    mode = raw.get('investment_mode', 'min_strength')
    upgrade_budget = bounded_integer(raw.get('upgrade_budget', 0), '升级卷轴预算', 0, 100)
    strength_budget = bounded_integer(raw.get('strength_budget', 0), '拟投入力量药剂', 0, 99)
    from .character_comparison import comparison_strength
    strength = comparison_strength(raw, 'a', raw['level_a'], strength_budget)
    planned = []
    for suffix, choice in zip(('a','b'), choices):
        identity, level = choice['id'], choice['level']
        tail = identity.rsplit('.',1)[-1]
        armor_tier = bounded_integer(raw.get('tier_'+suffix, 3), '原护甲阶数', 1, 5)
        missile=identity in MISSILE_PUBLIC_TYPES
        tier = MISSILE_PUBLIC_TYPES[identity][0] if missile else armor_tier if tail in CLASS_ARMORS else next((v for k,v in values.catalog.data['tiers'].items() if k.lower()==tail), None)
        if tier is None:
            raise ValueError('该装备的阶数尚未确认，无法规划力量门槛')
        req_tier = tier + 1 if tail == 'greataxe' else tier
        mastery = raw.get('mastery_'+suffix,'0')
        path=upgrade_path(raw,suffix,201)
        needed, thresholds, previous = None, [], None
        for spent,states in enumerate(path or []):
            levels=[displayed_upgrade_level(*state[:2],state[3]) for state in states]
            required=max(strength_requirement(req_tier,grade,mastery=='1')-(1 if missile else 0) for grade in levels)
            if spent == 0 or required != previous:
                thresholds.append({'upgrades':spent,'level':levels[0],'branch_levels':list(dict.fromkeys(levels)),
                                   'strength_requirement':required,'strength_deficit':max(0,required-strength),
                                   'within_budget':spent<=upgrade_budget,'condition':'按所有可达效果移除分支中最高力量需求核对；注魔保留不作为保证'})
            previous = required
            if needed is None and required <= strength:
                needed = spent
        alternatives = []
        for investment,states in enumerate((path[:upgrade_budget+1] if path is not None else [None])):
            branches=upgrade_branches(values,raw,suffix,states,investment,strength_budget=strength_budget)
            actual_level=branches[0]['level'] if branches else level
            cells=branches[0]['metric_rows'] if branches else physical_metric_rows(values,raw,suffix,level,strength)
            option={'upgrades':investment,'spent_upgrades':investment,'level':actual_level,
                'remaining_upgrades':upgrade_budget-investment,'spent_strength':strength_budget,'remaining_strength':0,
                'metric_rows':cells,'metrics':{cell['label']:cell['value'] for cell in cells},
                'changes':phase_changes(choice['current_metrics'],cells)}
            attach_upgrade_fields(option,branches if investment else [],original_infusion=raw.get('infusion_'+suffix,'0'),
                              original_curse=raw.get('curse_'+suffix,'unknown'))
            option['upgrade_pending']=path is None
            outcomes = [branch['metric_rows'] for branch in branches] or [cells]
            deficits = [metric_raw(rows, 'strength_deficit') for rows in outcomes]
            option['remaining_strength_deficit'] = max(deficits) if None not in deficits else None
            alternatives.append(option)
        spent=min(len(alternatives)-1,needed if mode=='min_strength' and needed is not None else upgrade_budget)
        final=alternatives[spent]
        planned_level=final['level'] if path is not None else None
        metric_rows=final['metric_rows'];metrics=final['metrics']
        planned.append({'id':identity,'name':choice['name'],'needed_upgrades':needed,
                        'within_budget':needed is not None and needed <= upgrade_budget if path is not None else None,
                        'planned_level':planned_level,'spent_upgrades':spent,
                        'remaining_strength_deficit':final['remaining_strength_deficit'],
                        'metrics':metrics,'metric_rows':metric_rows,'thresholds':thresholds,
                        'remaining_upgrades':upgrade_budget-spent,'alternatives':alternatives,
                        'upgrade_pending':path is None,'upgrade_branches':final['upgrade_branches'],
                        'explanation':('注魔假设未确认，升级预算待计算；当前仅列零卷投入。' if path is None else
                         '力量门槛按每步全部可达分支中最高需求核对，不保证保留注魔；硬化损失与之后的效果移除分步判断。')+
                         '力量药剂每瓶按增加1点基础力量试算；负等级装备按非负等级核对力量门槛。仅列装备基础条件，不代表最终伤害或实际消耗。'})
    return {'mode':mode,'upgrade_budget':upgrade_budget,'strength_budget':strength_budget,'effective_strength':strength,
            'choices':planned,'notice':'A、B 是分别使用同一预算的备选方案，不能同时花费这份资源。已计入所填有效力量的药剂不要再次作为拟投入药剂。已有附魔、硬化、诅咒和职业特殊规则仍须逐项核对；本次没有操作游戏。'}
