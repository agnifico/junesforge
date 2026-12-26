<script lang="ts">
	let { children } = $props();
</script>

<!-- Joratali's own tab icon. The PNG is for Safari, which can't use the SVG. -->
<svelte:head>
	<link rel="icon" type="image/png" sizes="64x64" href="/joratali-icon/icon-64.png" />
	<link rel="icon" type="image/svg+xml" sizes="any" href="/joratali-icon/icon.svg" />
</svelte:head>

{@render children()}
