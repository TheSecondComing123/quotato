<script lang="ts">
import { fold, tierOf } from '#lib/scale.ts';
import Chip from '#lib/ui/Chip.svelte';
import Facets from '#lib/ui/Facets.svelte';
import Field from '#lib/ui/Field.svelte';
import Group from '#lib/ui/Group.svelte';
import More from '#lib/ui/More.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import Scope from '#lib/ui/Scope.svelte';
import Seg from '#lib/ui/Seg.svelte';
import Summary from '#lib/ui/Summary.svelte';
import ViewMenu from '#lib/ui/ViewMenu.svelte';

// Dev only: the list primitives (Summary, toolbar, Scope, Group, More) over made-up rows at three sizes. Plain copy
// kept here and not in strings.ts, so none of it reaches a build.
const STATUS = ['Needs a fix', 'Needs a file', 'No notes yet', 'Ready'] as const;
const NAMES = ['Du Bois', 'Wells', 'Washington', 'Hale', 'Pembroke', 'Takahashi', 'Iyer', 'Nakamura', 'Wren', 'Cole'];
const make = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: i,
    title: `${NAMES[i % NAMES.length]}, ${['The long argument', 'Letters and speeches', 'The Springfield summer', 'A history in documents'][i % 4]} ${i + 1}`,
    status: STATUS[i % 7 === 0 ? 0 : i % 5 === 0 ? 1 : i % 3 === 0 ? 2 : 3],
    role: i % 3 === 0 ? 'primary' : 'secondary',
    q: [1 + (i % 8), 1 + ((i * 3) % 8)].filter((v, k, a) => a.indexOf(v) === k),
  }));
let size = $state('40');
let search = $state('');
let selected = $state<Record<string, string[]>>({});
let grouped = $state<'status' | 'none'>('status');
let opened = $state<Record<string, number>>({});
const all = $derived(make(Number(size)));
const rows = $derived(
  all.filter(
    (r) =>
      r.title.toLowerCase().includes(search.toLowerCase()) &&
      (!selected.status?.length || selected.status.includes(r.status)) &&
      (!selected.role?.length || selected.role.includes(r.role)),
  ),
);
const tier = $derived(tierOf(all.length));
const count = (f: (r: (typeof all)[number]) => boolean) => rows.filter(f).length;
const facets = $derived([
  {
    key: 'status',
    label: 'Status',
    options: STATUS.map((s) => ({ value: s, label: s, count: all.filter((r) => r.status === s).length })),
  },
  {
    key: 'role',
    label: 'Kind of source',
    options: ['primary', 'secondary'].map((r) => ({
      value: r,
      label: r === 'primary' ? 'Primary' : 'Secondary',
      count: all.filter((x) => x.role === r).length,
    })),
  },
]);
const groups = $derived(
  grouped === 'none'
    ? [{ key: 'all', label: 'All sources', rows }]
    : STATUS.map((s) => ({ key: s, label: s, rows: rows.filter((r) => r.status === s) })).filter((g) => g.rows.length),
);
const filters = $derived(
  Object.entries(selected).flatMap(([key, values]) => values.map((v) => ({ key: `${key}:${v}`, label: v }))),
);
let claim = $state(
  'The Niagara Movement, founded in 1905, rejected the gradualism of Booker T. Washington and demanded full civil liberties, and its argument and membership were the direct inheritance of the NAACP in 1909, even though the organisation was small, divided and short of money. '.repeat(
    3,
  ),
);
</script>

{#if import.meta.env.DEV}
<main class="q-content">
  <header class="q-topbar">
    <div class="q-topbar__crumbs"><h1 class="q-topbar__title">Kit</h1></div>
    <Seg label="Size" options={[{ value: '5', label: '5 items' }, { value: '40', label: '40' }, { value: '150', label: '150' }]} bind:value={size} />
  </header>

  <Summary
    total={all.length}
    noun={['source', 'sources']}
    partsLabel="Sources by status"
    needs={[
      { key: 'Needs a fix', text: 'need a fix', count: all.filter((r) => r.status === 'Needs a fix').length, icon: 'warning' },
      { key: 'Needs a file', text: 'need a file', count: all.filter((r) => r.status === 'Needs a file').length },
      { key: 'zero', text: 'are never shown', count: 0 },
    ]}
    parts={Array.from({ length: 8 }, (_, i) => ({ key: `q${i + 1}`, label: `Q${i + 1}`, colour: i + 1, count: (i * 7 + 3) % 11 * (all.length / 20) }))}
    onneed={(k) => (selected = { status: [k] })}
  />

  {#if tier !== 'tiny'}
    <div class="q-toolbar">
      <Field class="q-toolbar__search" hideLabel icon="magnifying-glass" label="Search sources" placeholder="Search sources" type="search" bind:value={search} />
      <Facets {facets} bind:selected />
      <div class="q-toolbar__end">
        <ViewMenu
          group={{ options: [{ value: 'status', label: 'Status' }, { value: 'none', label: 'None' }], value: grouped, onpick: (v) => (grouped = v) }}
          onfold={(open) => setOpen('kit', groups.map((g) => g.key), open)}
        />
      </div>
    </div>
  {/if}
  <Scope shown={rows.length} total={all.length} noun={['source', 'sources']} {filters}
    onremove={(k) => { const [key, v] = k.split(':'); selected = { ...selected, [key as string]: (selected[key as string] ?? []).filter((x) => x !== v) }; }}
    onclear={() => (selected = {})} />

  <div>
    {#each groups as g (g.key)}
      {@const f = fold(g.rows.length, opened[g.key] ?? 0)}
      <Group label={g.label} count={g.rows.length} open={isOpen('kit', g.key, g.key !== 'Ready' || tier !== 'large')} ontoggle={(o) => setOpen('kit', [g.key], o)}>
        <ul class="q-list">
          {#each g.rows.slice(0, f.shown) as r (r.id)}
            <li class="q-row">
              <div class="q-row__main"><div class="q-row__title">{r.title}</div><div class="q-row__meta">Book, 19{50 + r.id % 40}, {r.role}</div></div>
              <span class="q-row__end">{#each r.q.slice(0, 3) as n (n)}<Chip colour={n}>Q{n}</Chip>{/each}</span>
            </li>
          {/each}
        </ul>
        {#if f.left}<More left={f.left} onmore={() => (opened[g.key] = (opened[g.key] ?? 0) + 1)} />{/if}
      </Group>
    {/each}
  </div>
  <Field label="A long field (rows 3)" rows={3} bind:value={claim} />
</main>
{/if}
