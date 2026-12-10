#!/usr/bin/env python3
"""Lossless source reports stay untouched; emit normalized findings and complete groupings.
Usage: python3 docker/analyze-trivy.py BEFORE AFTER OUTPUT_DIRECTORY
"""
import collections
import csv
import hashlib
import json
from pathlib import Path
import sys


def analyze(path, destination, label):
    report = json.loads(path.read_text())
    rows = []
    for result in report.get('Results', []):
        for finding in result.get('Vulnerabilities', []):
            locations = finding.get('PkgPath', '')
            if not locations:
                locations = ';'.join(x.get('FilePath', '') for x in finding.get('Locations', []))
            origin = ('operating-system' if result.get('Class') == 'os-pkgs' else
                      'global-package-manager' if '/usr/local/lib/node_modules/npm/' in locations or 'usr/local/lib/node_modules/npm/' in locations else
                      'application' if 'app/node_modules/' in locations or 'app/node_modules/' in result['Target'] else
                      'runtime-or-other-language')
            rows.append(dict(origin=origin, target=result['Target'], type=result.get('Type'),
                             package=finding['PkgName'], package_id=finding.get('PkgID'),
                             path=locations, cve=finding['VulnerabilityID'], severity=finding['Severity'],
                             installed=finding['InstalledVersion'], fixed=finding.get('FixedVersion', ''),
                             status=finding.get('Status', ''), source=finding.get('DataSource', {}).get('ID'),
                             title=finding.get('Title', ''), url=finding.get('PrimaryURL', '')))
    (destination / f'{label}-findings.json').write_text(json.dumps(rows, indent=2) + '\n')
    with (destination / f'{label}-findings.csv').open('w', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]) if rows else ['origin'])
        writer.writeheader()
        writer.writerows(rows)
    groups = {}
    for dimension in ['origin', 'package', 'cve', 'severity', 'fixed']:
        grouped = collections.defaultdict(list)
        for row in rows:
            grouped[row[dimension] or '(none)'].append(row)
        groups[dimension] = dict(sorted(grouped.items()))
    (destination / f'{label}-groups.json').write_text(json.dumps(groups, indent=2) + '\n')
    summary = dict(report_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                   findings=len(rows), unique_cves=len(set(r['cve'] for r in rows)),
                   severity=dict(collections.Counter(r['severity'] for r in rows)),
                   origin=dict(collections.Counter(r['origin'] for r in rows)),
                   with_fix=sum(bool(r['fixed']) for r in rows),
                   without_fix=sum(not r['fixed'] for r in rows),
                   trivy=report.get('Trivy'), os=report.get('Metadata', {}).get('OS'))
    return rows, summary


def main():
    before, after, output = map(Path, sys.argv[1:])
    output.mkdir(parents=True, exist_ok=True)
    old, old_summary = analyze(before, output, 'before')
    new, new_summary = analyze(after, output, 'after')
    key = lambda row: (row['origin'], row['package'], row['cve'])
    old_keys, new_keys = {key(r) for r in old}, {key(r) for r in new}
    comparison = dict(before=old_summary, after=new_summary,
                      removed=[r for r in old if key(r) not in new_keys],
                      added=[r for r in new if key(r) not in old_keys],
                      remaining_without_fix=[r for r in new if not r['fixed']])
    (output / 'comparison.json').write_text(json.dumps(comparison, indent=2) + '\n')
    print(json.dumps({'before': old_summary, 'after': new_summary}, indent=2))


if __name__ == '__main__':
    main()
