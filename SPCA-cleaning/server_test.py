"""Persistence and local API checks; every test uses a disposable database."""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from server import RecordStore, make_server


def record(identifier='first'):
    return {'schemaVersion': 1, 'id': identifier, 'careDate': '2026-10-21',
            'volunteerName': 'UI Tester', 'entries': [
                {'kind': 'task', 'sectionId': 'rooms-cleaning', 'locationId': 'room-6', 'taskId': 'hallway-glass'}]}


class StoreTests(unittest.TestCase):
    def test_restart_repeats_and_idempotent_retries(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'records.sqlite3'
            store = RecordStore(path)
            store.add([record()])
            store.add([record()])
            store.add([record('repeat')])
            self.assertEqual(RecordStore(path).read(), [record(), record('repeat')])

    def test_invalid_import_does_not_partially_save(self):
        with tempfile.TemporaryDirectory() as folder:
            store = RecordStore(Path(folder) / 'records.sqlite3')
            with self.assertRaises(ValueError):
                store.add([record(), {**record('invalid'), 'careDate': '2026-02-31'}])
            self.assertEqual(store.read(), [])


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.database = Path(self.folder.name) / 'records.sqlite3'
        self.server = make_server(0, self.database)
        self.worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.worker.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.worker.join()
        self.folder.cleanup()

    def request(self, path, value=None, headers=None):
        data = None if value is None else json.dumps(value).encode('utf-8')
        request = Request(self.base + path, data=data, headers={'Content-Type': 'application/json', **(headers or {})})
        try:
            with urlopen(request, timeout=3) as response:
                return response.status, response.read()
        except HTTPError as error:
            return error.code, error.read()

    def test_save_read_and_import_existing_browser_records(self):
        self.assertEqual(json.loads(self.request('/api/records')[1])['records'], [])
        status, body = self.request('/api/records', {'record': record()})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['records'], [record()])
        self.request('/api/records/import', {'records': [record(), record('browser-record')]})
        self.assertEqual(json.loads(self.request('/api/records')[1])['records'], [record(), record('browser-record')])
        self.assertEqual(RecordStore(self.database).read(), [record(), record('browser-record')])

    def test_invalid_or_cross_origin_writes_are_rejected(self):
        self.assertEqual(self.request('/api/records', {'record': {'id': 'invalid'}})[0], 400)
        self.assertEqual(self.request('/api/records', {'record': record()}, {'Origin': 'https://example.com'})[0], 403)
        self.assertEqual(RecordStore(self.database).read(), [])

    def test_feeding_round_times_exceptions_and_repeats_survive_storage(self):
        locations = [f'room-{number}' for number in range(1, 9)] + ['playroom', 'condo-1', 'condo-2']
        entries = [{'kind': 'feeding-check', 'sectionId': 'condos-care' if location.startswith('condo') else 'rooms-feeding',
                    'locationId': location, 'catIds': ['cat-' + location], 'checkedAt': '2026-11-04T16:00:00.000Z'} for location in locations]
        entries.append({'kind': 'feeding-exception', 'sectionId': 'rooms-feeding', 'locationId': 'room-6',
                        'catId': 'poppy', 'catName': 'Poppy', 'issue': 'did-not-eat', 'note': 'Breakfast untouched.'})
        first = {**record('feeding-round'), 'careDate': '2026-11-04', 'submittedAt': '2026-11-04T17:00:00.000Z', 'entries': entries}
        self.assertEqual(self.request('/api/records', {'record': first})[0], 200)
        self.assertEqual(self.request('/api/records', {'record': first})[0], 200)
        repeat = {**first, 'id': 'feeding-round-repeat', 'submittedAt': '2026-11-04T20:00:00.000Z'}
        self.assertEqual(self.request('/api/records', {'record': repeat})[0], 200)
        self.assertEqual(json.loads(self.request('/api/records')[1])['records'], [first, repeat])
        self.assertEqual(RecordStore(self.database).read(), [first, repeat])

    def test_database_is_not_served_as_a_file(self):
        self.assertEqual(self.request('/.local-data/care-records.sqlite3')[0], 404)
        self.assertEqual(self.request('/%2elocal-data/care-records.sqlite3')[0], 404)
        self.assertEqual(self.request('/')[0], 200)

    def test_cat_profiles_share_checklist_history_by_id(self):
        cat = {'id': 'cat-poppy', 'name': 'Poppy', 'location': 'Room 6', 'chip': '000123', 'diet': 'Wet food'}
        status, body = self.request('/api/cat-profiles', {'profile': cat})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['profile']['chip'], '000123')
        self.assertEqual(json.loads(body)['profile']['spayNeuterStatus'], 'Unknown')
        status, body = self.request('/api/cat-profiles', {'profile': {**cat, 'spayNeuterStatus': 'Spayed'}})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['profile']['spayNeuterStatus'], 'Spayed')
        original = record()
        original['entries'].append({'kind': 'feeding-exception', 'catId': cat['id'], 'issue': 'did-not-eat',
                                    'note': 'Skipped breakfast.'})
        self.assertEqual(self.request('/api/records', {'record': original})[0], 200)
        saved = json.loads(self.request('/api/cat-history?cat=cat-poppy')[1])['entries']
        self.assertEqual([(entry['note'], entry['source']) for entry in saved], [('Skipped breakfast.', 'Checklist')])
        self.assertEqual(json.loads(self.request('/api/cat-history?cat=cat-other')[1])['entries'], [])
        self.assertEqual(RecordStore(self.database).read(), [original])

    def test_cat_entries_validate_and_save_for_each_cat_once(self):
        base = {'date': '2026-01-01', 'shift': 'AM', 'recordedBy': 'Volunteer'}
        cat = {'id': 'sample-room-6-0', 'sample': {'name': 'Poppy', 'location': 'Room 6'}}
        other = {'id': 'sample-room-6-1', 'sample': {'name': 'Theo', 'location': 'Room 6'}, 'note': 'Ate later.'}
        path = '/api/cat-history'

        def save(**fields):
            return self.request(path, {'entry': {**base, 'cats': [cat], **fields}})[0]

        def history(cat_id):
            return json.loads(self.request(path + '?cat=' + cat_id)[1])['entries']

        self.assertEqual(save(id='weight', kind='weight', pounds=12, ounces=15), 200)
        self.assertEqual(save(id='weight', kind='weight', pounds=12, ounces=15), 200)
        self.assertEqual(save(id='weight', kind='weight', pounds=12, ounces=14), 400)
        self.assertEqual(save(id='bad-weight', kind='weight', pounds=12, ounces=16), 400)
        self.assertEqual(save(id='observation', kind='observation', observations={'urine': 'Normal'}, healthConcerns='Sneezed'), 200)
        self.assertEqual(save(id='blank', kind='observation', observations={}), 400)
        self.assertEqual(save(id='future', kind='weight', pounds=12, ounces=0, date='9999-01-01'), 400)
        self.assertEqual(save(id='rollback', kind='exception', issue='ate-some', cats=[cat, {'id': 'missing'}]), 400)
        group = {'id': 'shared', 'kind': 'exception', 'issue': 'did-not-eat', 'cats': [cat, other], 'note': 'Wet food untouched.'}
        self.assertEqual(save(**group), 400)
        poppy = {entry['id']: entry for entry in history(cat['id'])}
        theo = history(other['id'])
        self.assertEqual(set(poppy), {'weight', 'observation'})
        self.assertEqual((poppy['weight']['pounds'], poppy['weight']['ounces']), (12, 15))
        self.assertEqual(poppy['observation']['healthConcerns'], 'Sneezed')
        self.assertEqual(theo, [])

    def test_weight_sheet_saves_atomically_and_lists_by_date(self):
        common = {'date': '2026-01-01', 'time': '09:15', 'recordedBy': 'Volunteer', 'kind': 'weight'}
        poppy = {**common, 'id': 'weight-poppy', 'pounds': 12, 'ounces': 3, 'cats': [
            {'id': 'sample-poppy', 'sample': {'name': 'Poppy', 'location': 'Room 6'}}]}
        theo = {**common, 'id': 'weight-theo', 'pounds': 8, 'ounces': 0, 'cats': [
            {'id': 'sample-theo', 'sample': {'name': 'Theo', 'location': 'Room 6'}}]}
        path = '/api/cat-weights'
        self.assertEqual(self.request(path, {'entries': [poppy, {**theo, 'time': '09:30'}]})[0], 400)
        self.assertEqual(self.request(path, {'entries': [poppy, {**theo, 'cats': [{'id': 'unknown'}]}]})[0], 400)
        self.assertEqual(json.loads(self.request('/api/cat-profiles')[1])['profiles'], [])
        status, first = self.request(path, {'entries': [poppy, theo]})
        self.assertEqual(status, 200)
        self.assertEqual(self.request(path, {'entries': [poppy, theo]}), (200, first))
        saved = json.loads(first)['entries']
        self.assertEqual([entry['pounds'] for entry in saved], [12, 8])
        self.assertTrue(all(entry['time'] == '09:15' for entry in saved))
        self.assertEqual(saved[0]['recordedAt'], saved[1]['recordedAt'])
        self.assertCountEqual(json.loads(self.request(path + '?date=2026-01-01')[1])['entries'], saved)
        self.assertEqual(json.loads(self.request(path + '?date=2026-01-02')[1])['entries'], [])
        self.assertEqual(json.loads(self.request('/api/cat-history?cat=sample-poppy')[1])['entries'], saved[:1])

        later = {**poppy, 'id': 'later', 'date': '2026-01-02', 'time': '16:00', 'pounds': 13}
        earlier = {**later, 'id': 'backdated-on-same-day', 'time': '08:00', 'pounds': 11}
        for entry in (later, earlier):
            self.assertEqual(self.request(path, {'entries': [entry]})[0], 200)
        sheet = json.loads(self.request(path + '?date=2026-01-03')[1])
        self.assertEqual(sheet['entries'], [])
        self.assertCountEqual(sheet['latestWeights'], [
            {'catId': 'sample-poppy', 'date': '2026-01-02', 'pounds': 13, 'ounces': 3},
            {'catId': 'sample-theo', 'date': '2026-01-01', 'pounds': 8, 'ounces': 0},
        ])

    def test_exact_observation_time_validates_and_sorts_with_older_shifts(self):
        base = {'date': '2026-01-01', 'recordedBy': 'Volunteer', 'kind': 'observation',
                'observations': {'water': 'Drank water'}, 'cats': [
                    {'id': 'sample-poppy', 'sample': {'name': 'Poppy', 'location': 'Room 6'}}]}
        path = '/api/cat-history'
        for fields in [{'id': 'old', 'shift': 'AM'}, {'id': 'evening', 'time': '18:42'},
                       {'id': 'morning', 'time': '08:05'}]:
            self.assertEqual(self.request(path, {'entry': {**base, **fields}})[0], 200)
        for invalid in ('24:00', '08:60', ''):
            self.assertEqual(self.request(path, {'entry': {**base, 'id': 'invalid', 'time': invalid}})[0], 400)
        entries = json.loads(self.request(path + '?cat=sample-poppy')[1])['entries']
        self.assertEqual([entry['id'] for entry in entries], ['evening', 'morning', 'old'])
        self.assertEqual([entry.get('time') for entry in entries], ['18:42', '08:05', None])

    def test_weight_time_cannot_be_later_than_the_current_eastern_minute(self):
        weight = {'id': 'weight', 'date': '2026-12-19', 'time': '13:06', 'recordedBy': 'Volunteer',
                  'kind': 'weight', 'pounds': 8, 'ounces': 0, 'cats': [
                      {'id': 'sample-poppy', 'sample': {'name': 'Poppy', 'location': 'Room 6'}}]}
        now = datetime(2026, 12, 19, 13, 5, 29, tzinfo=timezone(timedelta(hours=-5)))
        with patch('cat_profiles.eastern_now', return_value=now):
            self.assertEqual(self.request('/api/cat-weights', {'entries': [weight]})[0], 400)
            self.assertEqual(self.request('/api/cat-history', {'entry': weight})[0], 400)
            self.assertEqual(self.request('/api/cat-weights', {'entries': [{**weight, 'time': '13:05'}]})[0], 200)
            earlier = {**weight, 'id': 'earlier', 'date': '2026-12-18', 'time': '23:59'}
            self.assertEqual(self.request('/api/cat-history', {'entry': earlier})[0], 200)


if __name__ == '__main__':
    unittest.main()
