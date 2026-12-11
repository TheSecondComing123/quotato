<script lang="ts" generics="T extends string">
let {
  options,
  value = $bindable(),
  label,
  disabled = false,
}: { options: { value: T; label: string }[]; value: T; label: string; disabled?: boolean } = $props();
</script>

<div class="q-seg" role="group" aria-label={label}>
  {#each options as option (option.value)}
    <button type="button" aria-pressed={value === option.value} {disabled} onclick={() => (value = option.value)}>
      {option.label}
    </button>
  {/each}
</div>
