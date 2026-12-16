#!/usr/bin/env python3
"""Generate the native demo's read-only playbooks. Run with --check to detect drift."""

import argparse
import io
import runpy
import shutil
import sqlite3
import tempfile
from contextlib import closing, redirect_stdout
from pathlib import Path

DEMO = Path(__file__).resolve().parents[1] / 'samples' / 'demo'
CARE = DEMO / 'customer-care'
BAKERY = DEMO / 'bakery'
STARTERS = ('LH-20417', 'LH-20398')


def database(folder, name, path):
    with closing(sqlite3.connect(path / (name + '.sqlite'))) as db:
        db.executescript((folder / (name + '.sql')).read_text(encoding='utf-8'))
        db.commit()


def output(function, *args):
    stream = io.StringIO()
    with redirect_stdout(stream):
        function(*args)
    return stream.getvalue().strip()


def customers(support):
    sections = [f"# Larkfield Home support desk on {support['COMPLAINT_DAY']} (fictional)"]
    rows = support['query']('SELECT id, name, tier, member_since FROM customers ORDER BY id')[1]
    for customer_id, name, tier, since in rows:
        orders = support['query'](
            'SELECT id, placed_on, promised_by, delivered_on, total FROM orders WHERE customer_id=? ORDER BY placed_on DESC, id',
            (customer_id,)
        )[1]
        history = output(support['account_snapshot'], orders[0][0])
        lines = [f'## {name} ({customer_id}), {tier} since {since}', '', history.splitlines()[2], '']
        for order, placed, due, delivered, total in orders:
            lines.append(f'-   {order}, ${total:.2f}, placed {placed}, due {due}, delivered {delivered or "not yet"}')
        contacts, late = history.split('Past contacts:\n')[1].rsplit('\n', 1)
        lines.extend(['', 'Past contacts', '', *['-   ' + line.strip() for line in contacts.splitlines()], '', late])
        sections.append('\n'.join(lines))
    return '\n\n'.join(sections)


def operations(warehouse):
    sections = [f"# Larkfield Home fulfillment on {warehouse['TODAY']} (fictional)",
                '## Held orders', output(warehouse['held_orders'])]
    for order in STARTERS:
        sections.extend([f'## {order}', output(warehouse['investigate'], order)])
    sections.append('## Other shipments, latest tracking')
    for order, item, when, city, status in warehouse['query'](
        """SELECT order_id, item, at, location, status FROM order_lines JOIN shipments USING(order_id)
           JOIN carrier_events c USING(tracking)
           WHERE at = (SELECT max(at) FROM carrier_events WHERE tracking = c.tracking)
           ORDER BY order_id"""
    )[1]:
        if order not in STARTERS:
            sections.append(f'{order}, {item}, {when} in {city}. {status}.')
    return '\n\n'.join(section.replace('\n  ', '\n') for section in sections)


def policy(warehouse, rules):
    sections = [output(rules['read_policy']), '## Worked remedies for the two complaints',
                'Use the common steps and just one row. Repeat means another late delivery in the preceding 120 days (3.1).']
    for order in STARTERS:
        price, shipping, handed, wave = warehouse['query'](
            '''SELECT unit_price, shipping_paid, handed_to_carrier_at, wave FROM order_lines
               JOIN shipments USING(order_id) JOIN warehouse_events USING(order_id)
               WHERE order_id=? ORDER BY at LIMIT 1''', (order,)
        )[1][0]
        fault = 'carrier' if handed else 'larkfield'
        sections.append(f'### {order} if {fault.title()} fault, item ${price:.2f}, shipping ${shipping:.2f}')
        common = rules['_common'](fault, shipping)
        if fault == 'larkfield':
            held = warehouse['query'](
                "SELECT COUNT(DISTINCT order_id) FROM warehouse_events WHERE wave=? AND event LIKE '%failed%'", (wave,)
            )[1][0][0]
            if held > 3:
                common.append(f'open an operations incident for {wave} ({held} orders held, 3.3)')
        sections.append('\n'.join(f'-   {step[0].upper()}{step[1:]}.' for step in common))
        rows = []
        for tier in rules['TIERS']:
            for repeat in (False, True):
                applied, steps = rules['_remedy'](fault, tier, repeat, price, shipping)
                case = 'repeat' if repeat else 'no repeat'
                rows.append(f'-   {tier}, {case} → {applied}. ' + '. '.join(steps) + '.')
        sections.append('\n'.join(rows))
    return '\n\n'.join(sections)


def sales(db):
    rows = db.execute('''SELECT s.name, p.name, substr(week_start,1,7), SUM(units), SUM(revenue)
                         FROM weekly_sales JOIN products p ON p.id=product_id JOIN stores s ON s.id=store_id
                         GROUP BY 1,2,3 ORDER BY s.id,p.id,3''').fetchall()
    months = sorted({row[2] for row in rows})
    sections = ['# Bakery sales (fictional)',
                'Each week belongs to the month of its starting Monday. All revenue is in dollars.',
                f'## Product ranking by revenue, {months[0]} through {months[-1]}, both shops']
    totals = list(db.execute('''SELECT name, SUM(units), SUM(revenue) FROM weekly_sales
                           JOIN products ON products.id=product_id GROUP BY name ORDER BY 3 DESC, name'''))
    bars = ['```text', 'January–June 2026 revenue (USD)']
    for name, units, amount in totals:
        bar = '█' * round(24 * amount / totals[0][2])
        bars.append(f'{name:<21} {bar:<24} ${amount:,.2f}')
    sections.append('\n'.join([*bars, '```']))
    sections.append('Total units sold across both shops, by product')
    sections.append('\n'.join(f'-   {name}, {units:,}' for name, units, _ in totals))
    march = sorted(((units, shop) for shop, product, month, units, _ in rows
                    if month == '2026-03' and product == 'Croissant'), reverse=True)
    (high, first), (low, second) = march
    sections.append(f'March 2026 croissants sold by {first} totaled {high:,} units, {high-low:,} more than {second} ({low:,}).')
    for shop in dict.fromkeys(row[0] for row in rows):
        sections.extend([f'## {shop}', 'Monthly units / revenue in order of ' + ', '.join(months) + '.'])
        lines = []
        for name in dict.fromkeys(row[1] for row in rows):
            data = {m: f'{u}/${r:,.2f}' for s, p, m, u, r in rows if s == shop and p == name}
            lines.append(f'-   {name} — ' + ' · '.join(data[m] for m in months))
        sections.append('\n'.join(lines))
    return '\n\n'.join(sections)


def build(path):
    for name in ('support', 'fulfillment'):
        database(CARE, name, path)
    database(BAKERY, 'bakery', path)
    for filename in ('support_desk.py', 'fulfillment.py', 'policy_book.py', 'service-policy.md'):
        shutil.copyfile(CARE / filename, path / filename)
    support = runpy.run_path(str(path / 'support_desk.py'))
    warehouse = runpy.run_path(str(path / 'fulfillment.py'))
    rules = runpy.run_path(str(path / 'policy_book.py'))
    with closing(sqlite3.connect(path / 'bakery.sqlite')) as db:
        return {
            CARE / 'customer.md': customers(support),
            CARE / 'operations.md': operations(warehouse),
            CARE / 'policy.md': policy(warehouse, rules),
            BAKERY / 'sales.md': sales(db),
            BAKERY / 'handbook.md': '\n\n'.join(
                (DEMO.parent / 'etl' / 'data' / 'bakery-handbook' / f'{page}.md').read_text(encoding='utf-8').strip()
                for page in ('shops-and-hours', 'allergens-and-ingredients', 'staff-guide')
            ),
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Exit nonzero on missing or stale playbooks without writing them.')
    args = parser.parse_args()
    stale = False
    with tempfile.TemporaryDirectory() as temp:
        for file, text in build(Path(temp)).items():
            data = (text + '\n').encode('utf-8')
            if len(data) >= 8000:
                raise ValueError(f'{file.name} exceeds the demo playbook budget')
            if args.check:
                if not file.is_file() or file.read_bytes() != data:
                    print(f'Regenerate {file.relative_to(DEMO)} with python3 scripts/demo-playbooks.py')
                    stale = True
            else:
                file.write_bytes(data)
    return int(stale)


if __name__ == '__main__':
    raise SystemExit(main())
