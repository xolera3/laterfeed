<script lang="ts" generics="T extends string | number">
  import type { PresetOption } from '../constants';

  interface Props<T extends string | number> {
    id: string;
    label: string;
    description?: string;
    value: T;
    presets: readonly PresetOption<T>[];
    presetGroup?: { label: string; presets: readonly PresetOption<T>[] };
    allowCustom?: boolean;
    customUnit?: string;
    customMin?: number;
    customMax?: number;
    customPlaceholder?: string;
    customInputId?: string;
    clampCustom?: (val: string | number) => T;
    onchange: (value: T) => void;
  }

  const {
    id,
    label,
    description,
    value,
    presets,
    presetGroup,
    allowCustom = false,
    customUnit = 'min',
    customMin,
    customMax,
    customPlaceholder = 'Custom…',
    customInputId = `${id}-custom`,
    clampCustom,
    onchange,
  }: Props<T> = $props();

  let userChoseCustom = $state(false);
  let customInputEntered = $state<string | null>(null);

  const allPresets = $derived([...presets, ...(presetGroup?.presets ?? [])]);
  const isPresetValue = $derived(allPresets.some((p) => String(p.value) === String(value)));
  const isCustomActive = $derived(allowCustom && (userChoseCustom || !isPresetValue));
  const selectValue = $derived(isCustomActive ? 'custom' : String(value));
  const displayedCustomValue = $derived(
    customInputEntered ?? (!isPresetValue ? String(value) : '')
  );

  function handleSelectChange(e: Event) {
    const selected = (e.target as HTMLSelectElement).value;
    if (selected === 'custom') {
      userChoseCustom = true;
      customInputEntered = '';
    } else {
      userChoseCustom = false;
      customInputEntered = null;
      const matched = allPresets.find((p) => String(p.value) === selected);
      if (matched) {
        onchange(matched.value);
      }
    }
  }

  function handleCustomInput(e: Event) {
    customInputEntered = (e.target as HTMLInputElement).value;
  }

  function handleCustomChange(e: Event) {
    const target = e.target as HTMLInputElement;
    const raw = target.value.trim();
    if (!raw) {
      customInputEntered = '';
      target.value = ''; // Prevent stale UI if store doesn't update
      return;
    }
    const clamped = clampCustom ? clampCustom(raw) : (typeof value === 'number' ? Number(raw) : raw);
    customInputEntered = String(clamped);
    target.value = String(clamped); // Prevent stale UI
    onchange(clamped as T);
  }
</script>

<div class="setting-item vertical-mobile">
  <div class="setting-info">
    <label for={id}>{label}</label>
    {#if description}
      <span class="description">{description}</span>
    {/if}
  </div>
  <div class="setting-control sync-control-group">
    <select
      {id}
      class="custom-select"
      aria-label={label}
      value={selectValue}
      onchange={handleSelectChange}
    >
      {#each presets as preset (preset.value)}
        <option value={String(preset.value)}>{preset.label}</option>
      {/each}
      {#if presetGroup}
        <optgroup label={presetGroup.label}>
          {#each presetGroup.presets as preset (preset.value)}
            <option value={String(preset.value)}>{preset.label}</option>
          {/each}
        </optgroup>
      {/if}
      {#if allowCustom}
        <option value="custom">Custom…</option>
      {/if}
    </select>

    {#if allowCustom}
      <div
        id="{id}-custom-wrapper"
        class="custom-interval-wrapper"
        class:hidden={!isCustomActive}
      >
        <input
          type="number"
          id={customInputId}
          min={customMin}
          max={customMax}
          placeholder={customPlaceholder}
          class="custom-input"
          inputmode="numeric"
          autocomplete="off"
          aria-label={`Custom ${label}`}
          value={displayedCustomValue}
          oninput={handleCustomInput}
          onchange={handleCustomChange}
        />
        {#if customUnit}
          <span class="input-unit">{customUnit}</span>
        {/if}
      </div>
    {/if}
  </div>
</div>
