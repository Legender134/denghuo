"""Operation-level consistency, typed metrics and ownership of persistent state."""
import ast
import copy
from graphlib import TopologicalSorter
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from companion import alchemy, alchemy_flow
from companion.decisions import explain_comparison
from companion.engine import Catalog, PREFIX, analyze
from companion.exit_lifecycle import ExitLifecycle
from companion.game_workspace import GameWorkspace, comparison_summary
from companion.knowledge import KnowledgeWorkspace
from companion.public_build import project_build
from companion.public_skills import project_skills
from companion.public_talents import talent_points
from companion.saves import UnstableSave, list_slots
from companion.service import Session
from companion.settings_store import SettingsStore
from companion.values_data import EQUIPMENT_METRICS
from companion.values_decisions import compare_equipment
from companion.values_investment import metric_raw, phase_changes
from tests.test_alchemy_flow import goal, params, stock
from tests.test_native_controllers import ControllerFixture


HEALING = 'items.potions.potionofhealing'
SWORD = 'items.weapon.melee.sword'


def game(slot):
    return {'version': 922, 'depth': slot, 'energy': slot * 8, 'PotionOfHealing_known': True,
            'hero': {'class': 'WARRIOR', 'HP': 10, 'HT': 20, 'lvl': 2, 'STR': 10 + slot,
                     'inventory': [{'__className': PREFIX + 'items.potions.PotionOfHealing', 'quantity': slot}]}}


class WorkspaceOperationTests(ControllerFixture):
    def snapshot_pair(self):
        pair = []
        for slot in (1, 2):
            snap = self.session.snapshot()
            snap['settings']['mode'] = 'save'
            snap.update(active_slot=slot, revision=slot, modified=slot * 100, stale=False, error='',
                        data=analyze(game(slot), self.session.catalog))
            pair.append(snap)
        return pair

    def test_workspace_status_reads_one_slot_for_character_and_stock(self):
        with patch.object(self.session, 'snapshot', side_effect=self.snapshot_pair()) as read:
            payload = self.session.workspace_status()
            read.assert_called_once_with()
        character, stock = payload['character_scene'], payload['alchemy']['resources']
        self.assertEqual(character['source']['slot'], 1)
        self.assertEqual(character['current']['params']['base_strength'], 11)
        self.assertEqual(stock['source'], character['source'])
        self.assertEqual((stock['energy'], stock['instances'][0]['quantity']), (8, 1))
        item = next(row for row in payload['current'] if row['id'] == HEALING)
        self.assertEqual(item['lookup_context']['source'], stock['source'])

    def test_native_alchemy_import_uses_one_slot_and_latest_is_a_new_operation(self):
        workspace = GameWorkspace(SimpleNamespace(session=self.session, host=self.host))
        with patch.object(self.session, 'snapshot', side_effect=self.snapshot_pair()) as read:
            workspace.import_snapshot('alchemy')
            read.assert_called_once_with()
            source = workspace.sources['alchemy']
            self.assertEqual((source['slot'], source['snapshot_at']), (1, 100))
            for field in ('energy', 'resources'):
                self.assertIn('槽位 1', source['fields'][field])
            args = workspace.alchemy_args()
            self.assertEqual((args['energy'], args['resources'][0]['quantity']), (8, 1))
            latest = self.session.workspace_action({'action': 'alchemy-resources'})
            self.assertEqual(read.call_count, 2)
            self.assertEqual((latest['source']['slot'], latest['energy'], latest['instances'][0]['quantity']), (2, 16, 2))
            self.assertEqual(workspace.alchemy_args(), args)

    def test_zero_talent_and_physical_curse_round_trip_through_native_input(self):
        self.open('actors.hero.talent.strongman')
        self.lookup.variables['talent'].set('0')
        self.lookup.calculate()
        self.assertEqual(self.lookup.parameter_error, '')
        self.assertEqual(self.worker.args[1][1]['talent'], '0')
        self.finish()
        workspace = GameWorkspace(SimpleNamespace(session=self.session, host=self.host))
        for identity in (SWORD, 'items.armor.mailarmor', 'items.weapon.missiles.shuriken'):
            with self.subTest(identity=identity):
                workspace.raw['equipment'].update(id_a=identity, id_b=identity, curse_a='1', curse_b='0')
                result = compare_equipment(self.session.values, workspace.equipment_args())
                self.assertEqual((result['params']['curse_a'], result['params']['curse_b']), ('1', '0'))
                saved = self.session.knowledge.save('诅咒分支', 'equipment', None, result['params'])
                self.assertEqual(self.session.knowledge.reopen(saved['id'])['plan']['params']['curse_a'], '1')

    def test_metric_labels_can_change_without_changing_calculations(self):
        args = {'id_a': SWORD, 'id_b': SWORD, 'strength': 10, 'augment_b': 'SPEED',
                'planning': '1', 'upgrade_budget': 1}
        baseline = compare_equipment(self.session.values, args)
        with patch.dict(EQUIPMENT_METRICS, {key: ('译名 ' + key, unit)
                                           for key, (_, unit) in EQUIPMENT_METRICS.items()}):
            renamed = compare_equipment(self.session.values, args)
        for old, new in zip(baseline['choices'], renamed['choices']):
            self.assertIn('译名 attack_delay', new['current'])
            for phase in ('current_metrics', 'upgraded_metrics'):
                self.assertEqual({r['id']: r['raw'] for r in old[phase]}, {r['id']: r['raw'] for r in new[phase]})
        self.assertEqual(renamed['explanation']['tradeoff'], baseline['explanation']['tradeoff'])
        for field in ('values', 'display_values'):
            self.assertEqual({r['id']: r[field] for r in comparison_summary(baseline)['summary_rows']},
                             {r['id']: r[field] for r in comparison_summary(renamed)['summary_rows']})
        for old, new in zip(baseline['planning']['choices'], renamed['planning']['choices']):
            self.assertEqual(old['remaining_strength_deficit'], new['remaining_strength_deficit'])
        timed = next(r for r in renamed['choices'][1]['current_metrics'] if r['id'] == 'attack_delay')
        self.assertNotEqual(timed['raw'], float(timed['value']))
        left = dict(timed, raw=1.0000001, value='1')
        right = dict(timed, raw=1.0000002, value='1', label='另一译名')
        self.assertEqual(phase_changes([left], [right])[0]['difference'], '+1e-07')
        ring = 'items.rings.ringofevasion'
        ring_detail = self.session.values.detail(ring, {'level': 2})
        primary = next(row for block in ring_detail['blocks'] for row in block.get('primary_values', ())
                       if row.get('id') == 'evasion_multiplier')
        pair = compare_equipment(self.session.values, {'id_a': ring, 'id_b': ring, 'level_a': 2})
        self.assertEqual(primary['raw'], metric_raw(pair['choices'][0]['current_metrics'], 'evasion_multiplier'))

    def test_missing_strength_deficit_stays_unknown_in_plan_and_explanation(self):
        from companion import values_decisions
        collect = values_decisions.physical_metric_rows
        def without_deficit(*args):
            return [cell for cell in collect(*args) if cell.get('id') != 'strength_deficit']
        with patch.object(values_decisions, 'physical_metric_rows', without_deficit):
            result = compare_equipment(self.session.values, {'id_a': SWORD, 'id_b': SWORD,
                                       'planning': '1', 'upgrade_budget': 1})
        for row in result['planning']['choices']:
            self.assertIsNone(row['remaining_strength_deficit'])
            self.assertTrue(all(a['remaining_strength_deficit'] is None for a in row['alternatives']))
        self.assertIn('尚未确认', explain_comparison(result)['tradeoff'])


class DomainStateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog()

    def test_slot_state_tracks_the_active_read_during_replacement(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root/'game1'
            folder.mkdir()
            path = folder/'game.dat'
            path.write_text(json.dumps(game(1)), encoding='utf-8')
            session = Session(root/'settings.json', self.catalog)
            session.update_settings({'save_root': str(root), 'slot': 1})
            observed = list_slots(root)
            self.assertEqual(observed[0]['state'], 'valid')
            with patch('companion.saves.read_bundle', side_effect=UnstableSave('写入中')):
                self.assertEqual(list_slots(root)[0]['state'], 'unstable')
            # The directory scan finished before the game replaced the hero bundle.
            path.write_bytes(b'\x01')
            with patch('companion.service.list_slots', return_value=copy.deepcopy(observed)):
                session.refresh()
            snapshot = session.snapshot()
            self.assertEqual((snapshot['slot_state'], snapshot['slots'][0]['state']), ('ended', 'ended'))
            self.assertIsNone(snapshot['data'])

    def test_save_energy_requires_a_java_integer_including_zero(self):
        for value in (None, True, False, -1, 3.0, '7', 2**31, 0, 7):
            with self.subTest(value=value):
                source = game(1)
                if value is None:
                    del source['energy']
                else:
                    source['energy'] = value
                data = analyze(source, self.catalog)
                expected = value if type(value) is int and 0 <= value < 2**31 else None
                self.assertEqual(data['energy'], expected)
                snapshot = {'settings': {'mode': 'save'}, 'data': data}
                self.assertEqual(alchemy.resources_from_snapshot(snapshot=snapshot, catalog=self.catalog)['energy'], expected)

    def test_fixed_recipes_are_built_once_per_catalog_and_responses_are_detached(self):
        catalog = Catalog()
        session = SimpleNamespace(catalog=catalog, snapshot=lambda: {'settings': {'mode': 'save'}})
        with patch.object(alchemy, 'definitions', wraps=alchemy.definitions) as build:
            first = alchemy.status(session)
            self.assertEqual(len(first['recipes']), 61)
            first['recipes'][0]['inputs'][0]['name'] = '改名'
            second = alchemy.status(session)
            self.assertNotEqual(second['recipes'][0]['inputs'][0]['name'], '改名')
            build.assert_called_once_with()
            alchemy.recipe_list(Catalog())
            self.assertEqual(build.call_count, 2)
        with self.assertRaises(TypeError):
            catalog.fixed_recipes[0]['inputs'][0]['quantity'] = 9

    def test_discovery_forks_one_validated_ledger_and_isolates_attempts(self):
        args = params([goal('potion-healing')], [stock(HEALING, 2)], 4)
        ledger = alchemy_flow.Ledger(self.catalog, args)
        trial, other = ledger.fork(), ledger.fork()
        trial.goal(args['targets'][0], 1)
        trial.rows[0]['state']['level'] = 9
        self.assertEqual((other.rows, other.energy, other.outputs), (args['resources'], 4, []))
        self.assertEqual((ledger.rows, ledger.steps), (args['resources'], []))
        with patch.object(alchemy_flow, 'Ledger', wraps=alchemy_flow.Ledger) as init:
            found = alchemy_flow.discover(self.catalog, args)
            init.assert_called_once()
        self.assertTrue(next(row for row in found['recipes'] if row['id'] == 'potion-healing')['craftable'])

    def test_single_talent_and_spell_survive_unrelated_bad_armor(self):
        hero = {'class': 'CLERIC', 'armorAbility': {'__className': 'bad'},
                'replacements': {'DIVINE_SENSE': 'WAND_PRESERVATION'},
                'talents_tier_2': {'SUNRAY': 1, 'WAND_PRESERVATION': 2}}
        source = {'hero': hero, 'version': 922}
        self.assertEqual(project_build(source, self.catalog)['state'], 'unknown')
        self.assertEqual(talent_points(hero, 'WAND_PRESERVATION'), 2)
        self.assertEqual(project_skills(source, 922)['actors.hero.spells.sunray']['points'], 1)


class PersistenceTests(unittest.TestCase):
    def test_status_cache_is_detached_and_observes_primary_and_healthy_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'knowledge.json'
            store = KnowledgeWorkspace(path, None)
            store.favorite(SWORD, True)
            current = store.status()
            current['favorites'].clear()
            with patch.object(Path, 'open', side_effect=AssertionError('cached status opened a file')):
                self.assertEqual(store.status()['favorites'], [SWORD])
            healthy, = (path.parent/'knowledge-healthy').glob('*.json')
            original = healthy.read_bytes()
            healthy.write_bytes(b'corrupt')
            self.assertEqual(store.status()['healthy_copy_count'], 0)
            healthy.write_bytes(original)
            self.assertEqual(store.status()['healthy_copy_count'], 1)
            value, token = store.read_state()
            value['favorites'] = [HEALING]
            store.import_state(value, token)
            self.assertEqual(store.status()['favorites'], [HEALING])
            prior = path.stat()
            path.write_bytes(b'?' * prior.st_size)
            os.utime(path, ns=(prior.st_atime_ns, prior.st_mtime_ns + 1000000000))
            self.assertFalse(store.status()['available'])
            preview = store.repair_preview(healthy.stem)
            store.repair(preview['expected'], True, healthy.stem)
            self.assertEqual(store.status()['favorites'], [SWORD])

    def test_invalid_and_class_only_favorites_do_not_parse_rules(self):
        with tempfile.TemporaryDirectory() as tmp:
            session = Session(Path(tmp)/'settings.json')
            with patch('companion.service.NumericRules', side_effect=AssertionError('unexpected full rules load')):
                for action in ('remember', 'favorite'):
                    cmd = {'action': action, **({'enabled': True} if action == 'favorite' else {})}
                    for valid in (SWORD, 'actors.buffs.buff'):
                        session.workspace_action({**cmd, 'entry': valid})
                    with self.assertRaisesRegex(ValueError, '尚未收录'):
                        session.workspace_action({**cmd, 'entry': 'actors.buffs.no_such_buff'})

    def test_session_uses_one_store_and_one_durable_exit_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'settings.json'
            session = Session(path)
            self.assertIsInstance(session.settings_store, SettingsStore)
            self.assertIsInstance(session.exit_lifecycle, ExitLifecycle)
            session.update_settings({'save_root': tmp})
            self.assertEqual(session.settings_store.disk_fingerprint, SettingsStore.fingerprint(path.read_bytes()))
            try:
                result = session.prepare_shutdown()
                self.assertEqual(session.prepare_shutdown(), result)
            finally:
                for thread in (session._shutdown_thread, session._shutdown_receipt_thread):
                    if thread is not None:
                        thread.join(4)
                        self.assertFalse(thread.is_alive())
            self.assertTrue(result['ok'], result)
            self.assertEqual(json.loads((path.parent/'last-exit.json').read_bytes())['backup'], result)


class DependencyTests(unittest.TestCase):
    def test_package_import_graph_and_extracted_module_boundaries(self):
        package = Path(__file__).resolve().parents[1] / 'companion'
        sources = {p.stem: ast.parse(p.read_bytes()) for p in package.glob('*.py')}
        def dependencies(nodes):
            names = set()
            for node in nodes:
                if isinstance(node, ast.ImportFrom) and node.level:
                    names.update([node.module] if node.module else [alias.name for alias in node.names])
                elif isinstance(node, ast.ImportFrom) and (node.module or '').startswith('companion.'):
                    names.add(node.module.split('.')[1])
            return names
        # Eager module dependencies must initialize in topological order.
        graph = {name: dependencies(tree.body) & sources.keys() for name, tree in sources.items()}
        self.assertEqual(set(TopologicalSorter(graph).static_order()), set(sources))
        # Deferred imports must also respect the extracted controller/storage boundaries.
        for name, forbidden in {
                'floor_reference': {'native_workspace'}, 'formatting': {'native_workspace', 'floor_reference'},
                'paths': {'service', 'knowledge', 'backups', 'session_exit'},
                'startup_migration': {'paths', 'service'}, 'settings_store': {'service', 'exit_lifecycle'},
                'exit_lifecycle': {'service'}, 'public_talents': {'public_build', 'public_skills'}
        }.items():
            self.assertFalse(dependencies(ast.walk(sources[name])) & forbidden, name)
