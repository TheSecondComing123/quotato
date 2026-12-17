<script lang="ts" generics="G extends string, S extends string">
import { strings } from '../strings.ts';
import Button from './Button.svelte';
import Menu, { type MenuItem } from './Menu.svelte';
import { prefs, setDensity } from './prefs.svelte.ts';

// The View menu of a list screen: how it is grouped, how it is sorted, how dense it is, and fold or unfold every group.
// A screen passes only the choices it has; density is the student's, for every screen.
type Choice<T extends string> = { options: { value: T; label: string }[]; value: T; onpick: (v: T) => void };
let { group, sort, onfold }: { group?: Choice<G>; sort?: Choice<S>; onfold?: ((open: boolean) => void) | undefined } =
  $props();

const radios = <T extends string>(c: Choice<T>): MenuItem[] =>
  c.options.map((o) => ({ label: o.label, checked: c.value === o.value, onselect: () => c.onpick(o.value) }));
</script>

<Menu
  label={strings.view}
  align="end"
  items={[
    ...(group ? [{ heading: strings.groupBy }, ...radios(group), 'separator' as const] : []),
    ...(sort ? [{ heading: strings.sortBy }, ...radios(sort), 'separator' as const] : []),
    { heading: strings.density },
    { label: strings.comfortable, checked: prefs.density === 'comfortable', onselect: () => setDensity('comfortable') },
    { label: strings.compact, checked: prefs.density === 'compact', onselect: () => setDensity('compact') },
    ...(onfold
      ? [
          'separator' as const,
          { label: strings.collapseAll, onselect: () => onfold(false) },
          { label: strings.expandAll, onselect: () => onfold(true) },
        ]
      : []),
  ]}
>
  {#snippet trigger(props)}
    <Button {...props} icon="sliders-horizontal">{strings.view}</Button>
  {/snippet}
</Menu>
