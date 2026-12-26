<script lang="ts">
	let {
		label,
		value,
		mixed = false,
		note = '',
		onchange
	}: {
		label: string;
		value: boolean;
		mixed?: boolean;
		/** A line underneath saying what it does. */
		note?: string;
		onchange: (v: boolean) => void;
	} = $props();
	const id = $props.id();

	function toggle() {
		onchange(!value);
	}
	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			toggle();
		}
	}
</script>

<div class="toggle-row" class:noted={note}>
	<span class="fname">{label}</span>
	<div
		class="switch"
		class:on={value}
		class:mixed
		role="switch"
		aria-label={label}
		aria-checked={value}
		aria-describedby={note ? id : undefined}
		tabindex="0"
		onclick={toggle}
		onkeydown={onKeydown}
	>
		<div class="knob"></div>
	</div>
</div>
{#if note}<p class="field-note" {id}>{note}</p>{/if}
