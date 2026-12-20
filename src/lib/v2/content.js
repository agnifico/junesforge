/* =============================================================
   V2 CONTENT — single source of truth for the deck.
   Everything that is *words* or *links* lives here.
   Change copy here; the panels never hardcode text.
   ============================================================= */

/* ---- 00 · rail / meta ------------------------------------- */
export const LABELS = ['Agni', 'Design', 'Code', 'Products', 'Gallery', 'Roles', 'Contact'];

export const meta = {
	title: 'Junesforge — Agni, Designer & Engineer',
	wordmark: 'Junesforge',
	location: 'Bengaluru, India',
	year: '2026'
};

/* ---- 01 · IDENTITY ----------------------------------------
   The front door. Deliberately sparse: one identity line, one
   tagline, one creed, two doors, one piece of work. Anything
   that wants to be said twice gets said on a later screen. */
export const identity = {
	brand: {
		logo: '/images/Logo_Main.svg',
		wordmark: 'Junesforge'
	},

	/* The little pill at the top-right. Closed it is just the name;
	   hovering (or focusing) unfurls the sell. */
	teaser: {
		flag: 'New',
		short: 'Propsize',
		long: 'Try my new 3D editing app',
		href: '/propsize'
	},

	// One mono line: `greeting` sets light, `name` sets bold and accented.
	// Trailing space on the greeting is load-bearing — the two <span>s are
	// written flush in the markup so no whitespace sneaks between them.
	greeting: 'Hello, I am ',
	name: 'Agni',

	/* The tagline doubles as the navigation. Segments carrying a `goto`
	   become inline links into the deck; the rest is plain text. */
	tagline: [
		{ text: 'At junesforge, I ' },
		{ text: 'design things', goto: 1, tone: 'rust' },
		{ br: true }, // hard break so each link owns a line
		{ text: 'and ' },
		{ text: 'build them', goto: 2, tone: 'jade' },
		{ text: ' too.' }
	],

	/* Signs off the hero, under the creed. */
	signature: {
		role: 'Designer–Engineer', // the hyphenate appears exactly once on this screen
		location: 'Bengaluru, India'
	},
	creed: [
		'Human psychology, math, materials, intent, stories —',
		'for me, all are parameters of the same game called design.',
		"And I'm good at games."
	],

	/* The two big doors, parked for now — the tagline links do this job.
	   Flip `showDoors` back to true to bring the band back. */
	showDoors: false,
	doors: [
		{ n: '01', label: 'Design', goto: 1, tone: 'rust' },
		{ n: '02', label: 'Code', goto: 2, tone: 'jade' }
	],

	/* One highlighted piece. Swap `src` / `href` for whichever
	   project is leading that month. */
	featured: {
		kicker: '◦ Featured work',
		title: 'Fire Fighter Girl',
		meta: 'Role-playing Game · Solo build',
		// The tile cross-fades through these, centre-cropped — no fitting.
		shots: [
			'/images/firefighter/firefighter-1.jpg',
			'/images/firefighter/firefighter-2.jpg',
			'/images/firefighter/firefighter-3.jpg',
			'/images/firefighter/firefighter-4.jpg'
		],
		rotateMs: 5000,
		cta: 'Play now',
		href: 'https://firefightergirl.vercel.app/'
	},

	availability: 'Open to roles',
	docs: [
		{ label: 'Résumé', href: '/docs/Agnihotra Bhattacharya — Resume.pdf' },
		{ label: 'Dark', href: '/docs/Agnihotra Bhattacharya — Resume - Dark.pdf' }
	],

	/* `handle` unfurls on hover and is plain selectable text, so it can be
	   copied rather than only clicked. */
	socials: [
		{
			label: 'Dribbble',
			handle: 'jxnesforge',
			href: 'https://dribbble.com/jxnesforge',
			icon: '/images/dribbble.svg'
		},
		{
			label: 'Instagram',
			handle: 'jxnesforge',
			href: 'https://www.instagram.com/jxnesforge/',
			icon: '/images/insta.svg'
		},
		{
			label: 'LinkedIn',
			handle: 'agnihotra-bhattacharya',
			href: 'https://www.linkedin.com/in/agnihotra-bhattacharya/',
			icon: '/images/linkedin.svg'
		},
		{
			label: 'Email',
			handle: 'junesforge@proton.me',
			href: 'mailto:junesforge@proton.me',
			icon: '/images/mail.svg'
		}
	],

	hint: 'Scroll ↓'
};

/* ---- 02 · DESIGN ------------------------------------------- */
export const design = {
	index: '01',
	kicker: 'What I do — the art half',
	heading: 'DESIGN',
	lede: 'Positioning, language, imagery, storytelling.',
	items: [
		{
			n: '01',
			title: 'Branding',
			blurb:
				'Brand position translated into a design language and imagery, aligned to your goals.'
		},
		{
			n: '02',
			title: 'Logoworks',
			blurb: 'Marks, wordmarks, monograms.'
		},
		{
			n: '03',
			title: 'Graphic Design',
			blurb:
				'All-round editing and design. Posters, decks, editorial, packaging, whatever your org needs.'
		}
	],
	// The mark is inlined as a component (BrandMark.svelte), not loaded from a
	// file — see the note in there. All that is left to configure is its
	// accessible label.
	art: { caption: 'Future Wellbeing Congress — brand mark' },
	// the smaller, fixed offer: one more row under the three, at Agni's
	// request (2026-12-20), so it's seen sooner than down by the steps
	kit: {
		tag: 'New',
		title: 'Get your custom mini branding kit',
		line: 'A brand book, plus the rules and files your AI tools can follow.',
		cta: 'See an example',
		href: '/branding-kit/'
	}
};

/* ---- 03 · CODE --------------------------------------------- */
export const code = {
	index: '02',
	kicker: 'What I do — the engineering half',
	heading: 'CODE',
	lede: 'Shipped software, start to end.',
	items: [
		{
			n: '01',
			title: 'Applications',
			blurb: 'Tools, CRMs, ERPs, internal systems, databases — whatever an organisation needs for admin.'
		},
		{
			n: '02',
			title: 'Web Sites',
			blurb: 'Static, blogs, e-commerce, and 3D-heavy. Thoughfulness comes first.'
		},
		{
			n: '03',
			title: 'Games',
			blurb:
				'Browser-based games. Quest engines, turn-based combat, character sketching, art, storylining, level design.'
		}
	]
};

/* ---- 04 · PRODUCTS -----------------------------------------
   No `external` flag on these any more: every link out of the deck opens
   in a new tab regardless of whether it leaves the site, so there was
   nothing left reading it.
   Every digital thing I've shipped, in one place. Each card carries
   one wide shot — drop screenshots in at any size, they cover. */
export const products = {
	index: '03',
	kicker: 'Things I made for myself',
	heading: 'Products',
	caption: 'Five apps · built solo',
	cards: [
		{
			status: 'Live',
			live: true,
			title: 'Propsize',
			meta: '3D editor · In-browser',
			blurb: 'Measure, resize and refit props to real-world scale. No install.',
			cta: 'Open the tool',
			href: '/propsize',
			src: '/images/products/propsize.jpg',
			tone: 'jade'
		},
		{
			status: 'Playable',
			title: 'FFG - Fire Fighter Girl',
			meta: 'Game · Solo build',
			blurb: 'An open world you fly through. Built solo, start to finish.',
			cta: 'Play now',
			href: 'https://firefightergirl.vercel.app/',
			src: '/images/products/firefighter-girl.jpg',
			crop: 'hud', // push past the game's own HUD strip
			tone: 'rust'
		},
		{
			status: 'Playable',
			title: "Dawn's Journey",
			meta: 'Browser RPG · Solo build',
			blurb: 'Quest engine, turn-based combat, a hand-drawn world. No backend.',
			cta: 'Play now',
			href: 'https://dawns-journey.vercel.app/',
			src: '/images/products/dawns-journey.jpg',
			tone: 'brass'
		},
		{
			status: 'Playable',
			title: 'Chessboard Battlefield',
			meta: 'Combat sim · Solo build',
			blurb: 'Top-down tactics on a chequered field. Move, hold ground, spend abilities.',
			cta: 'Play now',
			href: 'https://chessboard-combat.vercel.app/',
			src: '/images/products/chessboard-battlefield.jpg',
			tone: 'brass'
		},
		{
			status: 'Live',
			live: true,
			title: 'Arboreum',
			meta: 'Notes app · Solo build',
			blurb: 'A notes app where what you write grows into a garden of trees.',
			cta: 'Open the app',
			href: 'https://arboreum-v2.vercel.app',
			src: '/images/products/arboreum.jpg',
			tone: 'jade'
		}
	]
};

/* ---- 05 · GALLERY (was "Evidence") ------------------------- */
export const gallery = {
	index: '04',
	kicker: 'Selected work',
	heading: 'Gallery',
	outbound: { label: 'The rest lives on Dribbble →', href: 'https://dribbble.com/jxnesforge' },
	// `wide: true` makes a tile span two columns (the hero tile).
	tiles: [
		{
			wide: true,
			kicker: 'Illustration · Series',
			title: 'Isometric Cities',
			src: '/images/project-isometric.jpg',
			href: 'https://dribbble.com/jxnesforge',
			tone: 'ink'
		},
		{
			kicker: 'Conference · Logo',
			title: 'ESG Summit',
			src: '/images/ESG1.png',
			href: 'https://dribbble.com/shots/27290136-ESG-An-Event-Logo',
			tone: 'ink'
		},
		{
			kicker: 'Conference · Logo',
			title: 'Future Wellbeing',
			src: '/images/FWC1.png',
			href: 'https://dribbble.com/shots/27290166-Event-Logo-Future-Wellbeing-Congress',
			tone: 'sand'
		},
		{
			kicker: 'Illustration',
			title: 'Forge Blueprints',
			src: '/images/project-forge.svg',
			href: 'https://dribbble.com/shots/25752613-Forge-Blueprints',
			tone: 'ink'
		},
		{
			kicker: '36 Days of Type',
			title: 'Letterforms',
			src: '/images/project-type.webp',
			href: 'https://dribbble.com/jxnesforge',
			tone: 'sand'
		},
		{
			kicker: 'Logoworks · Conference',
			title: 'Event · Logo',
			src: '/images/GCEC2.jpg',
			fit: 'contain', // a mark on an empty field — cropping it just hides the logo
			href: 'https://dribbble.com/shots/25752613-Forge-Blueprints',
			tone: 'ink'
		}
	]
};

/* ---- 06 · ROLES + HISTORY ---------------------------------- */
export const roles = {
	status: 'Open to roles',
	// One title, not two: "Product Designer · Designer–Engineer" wrapped to a
	// second line on every phone and repeated a role the landing screen already
	// states. The Freelance / Design · Branding · Web aside is gone for the same
	// reason — the Design and Code panels establish the service list in full.
	primary: {
		title: 'Product Designer and Developer',
		meta: 'Full-time · Remote'
	},
	docs: [
		{ label: 'Résumé', href: '/docs/Agnihotra Bhattacharya — Resume.pdf' },
		{ label: 'Dark', href: '/docs/Agnihotra Bhattacharya — Resume - Dark.pdf' }
	],
	historyKicker: '◦ Somewhere behind',
	history: [
		{
			when: '2015–2019',
			what: 'MIT Manipal',
			detail: 'Computer & Communication Engineering.',
			tone: 'rust'
		},
		{
			when: '2017–2019',
			what: 'Editor-in-Chief, MTTN',
			detail: '150+ writers, artists and photographers across 22 colleges.'
		},
		{
			when: '2019–2023',
			what: 'Juniper Networks',
			detail: 'Internal AI tools. A network-focused language model for ~150 engineers.'
		},
		{
			when: 'Since 2023',
			what: 'Independent',
			detail: 'A studio of one. Currently: games, tools, and whatever counts as fun.',
			tone: 'jade'
		}
	],
	toolbeltKicker: '◦ Also in the toolbelt',
	toolbelt:
		'Data analytics · AI image & video · Video editing · Audio mixing · Photography · Content writing'
};

/* ---- 07 · CONTACT ------------------------------------------ */
export const contact = {
	quote: 'Out beyond the world of code and art, there is a field where they merge.',
	quoteTail: "I'll meet you there.",
	monogram: 'JF',
	links: [
		{ label: 'junesforge@proton.me', href: 'mailto:junesforge@proton.me', primary: true },
		// Icon-only in the closing panel: the landing screen already spells these
		// out in its utility strip, so repeating the wordmarks here just competes
		// with the address, which is the one thing this panel is asking for.
		{
			label: 'LinkedIn',
			href: 'https://www.linkedin.com/in/agnihotra-bhattacharya/',
			icon: '/images/linkedin.svg'
		},
		{ label: 'Dribbble', href: 'https://dribbble.com/jxnesforge', icon: '/images/dribbble.svg' },
		{ label: 'Instagram', href: 'https://www.instagram.com/jxnesforge/', icon: '/images/insta.svg' },
		{ label: 'YouTube', href: 'https://www.youtube.com/@junesforge', icon: '/images/youtube.svg' }
	],
	footLeft: 'Junesforge · Bengaluru · 2026',
	footRight: 'Designed & built by Agni'
};

/* =============================================================
   STUDIO — the freelance-facing home at /.
   The deck above is still what `/` renders. Design, Code and
   Contact are shared and locked; everything below is new.
   Lines marked REVIEW are provisional claims or numbers that
   only Agni can confirm.
   ============================================================= */

export const STUDIO_LABELS = ['Home', 'Design', 'Code', 'Work', 'Why', 'Process', 'Questions', 'Contact'];

const EMAIL = 'junesforge@proton.me';

/* A mailto that opens with the three questions every first call needs. */
export const enquiry = {
	label: 'Start a project',
	href:
		`mailto:${EMAIL}?subject=${encodeURIComponent('New project enquiry')}` +
		`&body=${encodeURIComponent("Hi Agni,\n\nWhat I'm building:\n\nRough budget:\n\nWhen I'd like it live:\n\n")}`
};

export const studioMeta = {
	title: 'Junesforge — Solo Studio',
	description:
		'Junesforge is an independent design and development studio in Bengaluru. Websites, brands and web apps for small businesses, from first call to launch.'
};

/* ---- HERO --------------------------------------------------
   The nav sits on the home screen; the claim, lede and buttons
   sit beside the exploded chip on the second screen. */
export const hero = {
	nav: [
		// in page order; `goto` is the screen's id, its label in lower case
		// `href` instead: a link off the site, opened in a new tab
		{ label: 'Work', goto: 'work' },
		{ label: 'Process & FAQ', goto: 'process' }, // the two screens run together
		{ label: 'Contact', goto: 'contact' },
		{ label: 'About me', href: 'https://agnifico.vercel.app/' }
	],
	// Rendered as two lines; the second takes the accent.
	headline: ['Agency-grade work.', 'Without the agency.'],
	// Beside Start a project: the whole argument, now that the Why screen is off the home page.
	agencies: { label: 'Why not an agency', href: '/agencies' },
	/* "works from the whole map", not "holds every part": which parts
	   of the circuit Agni owns, directs or brings a partner in for is
	   still to be marked (see the board). */
	lede:
		'Junesforge is a one person studio. I design and build brands, websites and web apps, with a design thinking that combines my computer science and engineering background, with my artistic vision.',
	place: 'Bengaluru, India · working with clients anywhere'
};

/* ---- THE CHIP (the home scene) -----------------------------
   The home scene (panels/Board.svelte) opens on the title (words)
   over the processor, its lid already marked (chip.lid below); then
   it takes the circuit apart beside the hero's claim above (panels/Claim.svelte). Pillar names and their cards
   are in brand-graph.js. */
export const board = {
	// Over the resting board, as large as the page allows.
	// One line each; the line at `accent` takes the green.
	words: ['Cross-domain', 'design', 'thinking.'],
	accent: 0,
	// The button bottom right that opens the whole circuit, and closes it.
	// `cta`/`shut`: the words on the button; open/close: its full name
	// (which starts with those words, so voice control can say them)
	expand: {
		cta: 'See how I think',
		shut: 'Close',
		open: 'See how I think: open the full circuit',
		close: 'Close the full circuit'
	},
	// Read out to screen readers when it opens.
	keys: 'Arrow keys step through the parts. Escape closes.',
	// The chip readout: what a part takes its values from.
	takesFrom: 'Takes from',
	source: 'Everything else starts here',
	/* Not on the page right now. Agni's own line: no Ogilvy original
	   turned up, so it carries no attribution if it comes back. */
	line: ['Marketing is 10% creativity', 'and 90% systems.'],
	/* The processor is all of marketing. `maker`, `name` and `part`
	   are lettered on its lid; `does` is read out to screen readers.
	   `lid: 'logo'` shows the Junesforge logo there instead, on the
	   home screen.
	   REVIEW: the part number is a nod to the line, 10% and 90%. */
	chip: {
		maker: 'Junesforge',
		part: 'MK-1090',
		name: 'Marketing',
		does: 'Turns attention into revenue',
		lid: 'logo' // 'name' | 'logo'
	},
	alt: 'Cross-domain design thinking, drawn as one integrated circuit: a processor marked with the Junesforge logo, the brand at its core, wired to its substance, material, rules, form and signal.'
};

/* ---- 05 · WORK ---------------------------------------------
   `kind` is the tag on the tile and the card.
   `hidden: true` keeps an item out of the page (and out of the
   prerender crawl) without deleting it. */
export const work = {
	heading: 'Work',
	/* Websites come first, in the biggest boxes: each one is the live
	   page, which scrolls through itself on hover and opens full-screen
	   on a click. In threes: one big beside two stacked. `site` is the
	   page in static/; point at its index.html, not the folder, so the
	   prerender takes it for a file.
	   REVIEW: the lines are placeholders until Agni's card.md lands. */
	sites: [
		{
			kind: 'Landing page',
			title: 'Lowlight',
			type: 'A nighttime photo walk',
			site: '/work/lowlight/index.html'
		},
		{
			kind: 'Landing page',
			title: 'Mist & Mill',
			type: 'A coffee tasting room in Coorg',
			site: '/branding-kit/site/index.html'
		},
		{
			kind: 'Personal',
			title: 'Manipal Archive',
			type: 'An ode to my time in college',
			site: '/work/manipal-archive/index.html'
		}
	],
	// The full-screen view of a website.
	view: { newTab: 'Open in a new tab', close: 'Close' },
	items: [
		/* `images`, in order: the first is the wall tile; the first three
		   are the card's feature carousel; the rest fill the framed
		   gallery below it. The wall runs in this order. */
		{
			kind: 'Product',
			title: 'Solve the Cube',
			type: '3D learning site · live',
			brief: "An interactive 3D guide that teaches anyone to solve the Rubik's Cube, one real cube at a time.",
			did: 'Concept, information design, visual design and solvers, directed in fewer than ten prompts.',
			links: [{ label: 'Open the guide', href: 'https://solve-the-cube-rho.vercel.app' }],
			images: [
				{
					src: '/images/work/cube/cube-home-poster.jpg',
					alt: 'A glossy 3D Rubik\'s Cube floating between the two lines of the headline "Every scramble has a way home."'
				},
				{
					src: '/images/work/cube/cube-notation-turn.jpg',
					alt: 'The right face of the cube turning, with a curved arrow, a label, and the move "R" shown in a box beside the caption.'
				},
				{
					src: '/images/work/cube/cube-finish-compare.jpg',
					alt: "The solved cube beside a summary of moves per step and the same scramble's move count in Beginner, CFOP and ZZ."
				},
				{
					src: '/images/work/cube/cube-anatomy-exploded.jpg',
					alt: 'The cube exploded around its core, with an edge piece highlighted and labelled "Edge × 12".'
				},
				{
					src: '/images/work/cube/cube-solve-guided-step.jpg',
					alt: 'A guided step card for "White corners" next to the cube, with the step rail along the bottom.'
				},
				{
					src: '/images/work/cube/cube-slow-motion-player.jpg',
					alt: 'The slow-motion player replaying a step move by move, with the current move highlighted and a turn arrow on the cube.'
				},
				{
					src: '/images/work/cube/cube-free-play.jpg',
					alt: 'Free play mode with a scrambled cube, a move pad and an algorithm input.'
				},
				{
					src: '/images/work/cube/cube-skin-macaron.jpg',
					alt: 'The cube in a matte pastel skin, with the solved layers lit and the rest dimmed.'
				},
				{
					src: '/images/work/cube/cube-mobile-notation.jpg',
					alt: 'The notation chapter on a phone, with the cube, the current move and the caption stacked.'
				},
				{
					src: '/images/work/cube/cube-mobile-anatomy.jpg',
					alt: 'The exploded cube on a phone, highlighting the eight corners above a caption card.'
				},
				{
					src: '/images/work/cube/cube-mobile-solve.jpg',
					alt: 'A guided step on a phone, with the cube above the step card and the step rail.'
				},
				{
					src: '/images/work/cube/cube-mobile-free-play.jpg',
					alt: 'Free play on a phone, with the move history, algorithm input and move pad.'
				}
			]
		},
		{
			kind: 'Client',
			title: 'ESG summit',
			type: 'Event logo',
			brief: 'An environment summit, needing a mark that works on a lanyard and on a stage screen.',
			did: 'The logo: a banner mark reading Env Soc Gov.',
			links: [{ label: 'See it on Dribbble', href: 'https://dribbble.com/shots/27290136-ESG-An-Event-Logo' }],
			images: [{ src: '/images/work/logos/esg.webp', alt: 'Red banner mark reading Env Soc Gov.' }]
		},
		{
			kind: 'Client',
			title: 'Future Wellbeing Congress',
			type: 'Event logo',
			brief: 'An international congress, needing a mark that works on a lanyard and on a stage screen.',
			did: 'Two marks: a butterfly, and a rising sun for the 2026 edition.',
			links: [
				{
					label: 'See it on Dribbble',
					href: 'https://dribbble.com/shots/27290166-Event-Logo-Future-Wellbeing-Congress'
				}
			],
			images: [
				{
					src: '/images/work/logos/fwc-butterfly.webp',
					alt: 'Butterfly mark in greens and orange beside the words Future Wellbeing Congress.'
				},
				{ src: '/images/work/logos/fwc-sun.webp', alt: 'Rising-sun mark beside the words Future Wellbeing Congress 2026.' }
			]
		},
		{
			kind: 'Product',
			title: 'Propsize',
			type: '3D editor · live',
			brief: 'Measure, resize and refit 3D props to real-world scale, in the browser.',
			did: 'Product design, the 3D engine, and the editor UI. Built and shipped solo.',
			links: [{ label: 'Open the tool', href: '/propsize' }],
			images: [
				{
					src: '/images/work/propsize/propsize-watchtower.jpg',
					alt: 'A blue and white low-poly watchtower in the Propsize editor, with its parts listed on the left and position, rotation and scale on the right.'
				},
				{
					src: '/images/work/propsize/propsize-library.jpg',
					alt: 'A snowy pine tree picked from a model library and placed in the scene, inside a sizing box.'
				},
				{
					src: '/images/work/propsize/propsize-tree.jpg',
					alt: "A snowy pine and a bare birch on a grid, with move arrows and a panel showing the pine's size in metres."
				},
				{
					src: '/images/work/propsize/propsize-modeling.jpg',
					alt: 'A blocky shape in modeling mode, its corners marked as points and one face highlighted.'
				}
			]
		},
		{
			kind: 'Game',
			title: "Dawn's Journey",
			type: 'Browser RPG · playable',
			brief: 'A role-playing game in a hand-drawn world, that runs entirely in the browser.',
			did: 'Quest engine, turn-based combat and the world itself. Built solo, with no backend.',
			links: [{ label: 'Play it', href: 'https://dawns-journey.vercel.app/' }],
			images: [
				{
					src: '/images/work/dawns-journey/dj-waterfall.jpg',
					alt: 'A pixel-art forest where a waterfall steps down into a river, inside the game frame.'
				},
				{
					src: '/images/work/dawns-journey/dj-snow.jpg',
					alt: 'A snowy pixel-art plaza ringed with ice, under an achievement banner reading Wanderer.'
				},
				{
					src: '/images/work/dawns-journey/dj-character.jpg',
					alt: "A character's screen: stats down the left, equipped weapons, and a grid of materials."
				},
				{
					src: '/images/work/dawns-journey/dj-combat.jpg',
					alt: "Turn-based combat: the player's and the enemy's stats side by side, over a bar of skills."
				},
				{
					src: '/images/work/dawns-journey/nuvatra.webp',
					alt: "Pixel-art map of Nuvatra's main island, with a farm, a forest plateau, a lab and a river running to the sea."
				}
			]
		},
		{
			kind: 'Product',
			title: 'Arboreum',
			type: 'Notes app · live',
			brief: 'A notes app where what you write grows into a garden of trees.',
			did: 'Concept, interface and build, start to finish.',
			links: [{ label: 'Open the app', href: 'https://arboreum-v2.vercel.app' }],
			images: [
				{
					src: '/images/work/arboreum/arboreum-welcome.jpg',
					alt: "Arboreum's welcome note on a dark screen set into a cream and brown handheld console, with a D-pad, A and B buttons, and a small pixel-art map of trees."
				},
				{
					src: '/images/work/arboreum/arboreum-editor.jpg',
					alt: 'A note with numbered lists, checkboxes and a code block, above a row of formatting keys styled as console buttons.'
				},
				{
					src: '/images/work/arboreum/arboreum-wide.jpg',
					alt: "Arboreum's note editor stretched across a wide screen, under the console's camera and nameplate."
				},
				{
					src: '/images/work/arboreum/arboreum-mobile.jpg',
					alt: 'Arboreum on a phone: the console, upright, with the note on its screen and the D-pad below.'
				}
			]
		},
		{
			kind: 'Game',
			title: 'Fire Fighter Girl',
			type: 'Browser game · playable',
			brief: 'An open world you fly through.',
			did: 'Built solo, start to finish.',
			links: [{ label: 'Play it', href: 'https://firefightergirl.vercel.app/' }],
			images: [
				{
					src: '/images/work/firefighter-girl/ffg-shallows.jpg',
					alt: 'Palm-covered sandbars in shallow turquoise water, with a sailing ship on the horizon and rocks floating overhead.'
				},
				{
					src: '/images/work/firefighter-girl/ffg-kallisti.jpg',
					alt: 'A white-walled hill town above a turquoise bay, with a temple on the cliff and rocks floating overhead.'
				},
				{
					src: '/images/work/firefighter-girl/ffg-takama.jpg',
					alt: 'A terraced island with a pagoda and a red-railed path up a rock spire, floating above pink clouds.'
				},
				{
					src: '/images/work/firefighter-girl/ffg-dwarka.jpg',
					alt: 'A sandstone city of domes and lit windows at dusk, with a palace on the skyline.'
				},
				{
					src: '/images/work/firefighter-girl/ffg-fjord.jpg',
					alt: 'A deep blue fjord between dark cliffs dusted with snow, with flat ice floes on the water.'
				}
			]
		},
		{
			kind: 'Client',
			title: 'GCC Conference on Energy Communication',
			type: 'Event logo',
			brief: 'An international conference, needing a mark that works on a lanyard and on a stage screen.',
			did: 'The logo: a GCEC monogram over the full name.',
			links: [
				{
					label: 'See it on Dribbble',
					href: 'https://dribbble.com/shots/27290153-Event-Logos-5-GCC-Conference-on-Energy-Communication'
				}
			],
			images: [
				{ src: '/images/work/logos/gcc-energy.webp', alt: 'GCEC monogram over the words GCC Conference on Energy Communication.' }
			]
		},
		{
			kind: 'Game',
			title: 'Chessboard Battlefield',
			type: 'Tactics game · playable',
			brief: 'Top-down tactics on a chequered field: move, hold ground, spend abilities.',
			did: 'Rules, interface and build. Built solo.',
			links: [{ label: 'Play it', href: 'https://chessboard-combat.vercel.app/' }],
			images: [
				{
					src: '/images/work/chessboard/cb-poster.jpg',
					alt: 'Poster: Maria Elena, in white with fire at her hands, beside the battle grid, under the title Chessboard Battlefield.'
				},
				{
					src: '/images/work/chessboard/cb-battle.jpg',
					alt: 'A battle on a grid: the team down the left, a green dragon to fight at the top, the combat log on the right.'
				}
			]
		}
	]
};

/* ---- PACKAGES (screen 07, with the FAQ) --------------------
   The page shows each one's name, who it is for and how long it
   takes. `includes`, `from` and `priceFallback` are not on the page
   any more; they are kept for the call. REVIEW all of it. */
/* Since 2026-12-20 the packages have no screen of their own: "How a
   project runs" shows each one's name and time under the step it
   belongs to (`packs` on the steps below). `for` and `includes` are
   kept here but not shown. */
export const packages = {
	heading: 'Ways to work together', // not shown
	items: [
		{
			name: 'Launch',
			for: 'A new business, or a relaunch that is overdue.',
			includes: [
				'Up to five pages, mobile first',
				'Help writing the copy',
				'Contact or booking form',
				'Search basics and analytics',
				'Hosting set up in your name'
			],
			time: '2–3 weeks',
			from: null
		},
		{
			name: 'Brand + Site',
			for: 'When you need to look like yourself before you go live.',
			includes: [
				'Logo and wordmark',
				'Colour and type system',
				'Social and print kit',
				'Everything in Launch'
			],
			time: '4–6 weeks',
			from: null,
			featured: true
		},
		{
			name: 'Web app',
			for: 'Bookings, dashboards, inventory, admin panels, the internal tool you keep doing by hand.',
			includes: [
				'Workflow mapping before any screens',
				'Designed and built end to end',
				'Logins, roles and a real database',
				'Handover docs your next developer can read'
			],
			time: 'Scoped on a call',
			from: null
		},
		{
			name: 'Care',
			for: 'After launch, for anyone who would rather not think about it.',
			includes: [
				'Updates, fixes and small changes',
				'Uptime and backup checks',
				'A monthly report in plain language'
			],
			time: 'Monthly',
			from: null
		}
	],
	priceFallback: 'Fixed quote after a 20-minute call'
};

/* ---- 07 · PROCESS (the packages sit inside the steps) ------- */
export const process = {
	heading: 'How a project runs',
	steps: [
		{ title: 'A 20-minute call', blurb: 'Free. What you need, and whether I’m the right fit.' },
		{ title: 'A written proposal', blurb: 'Scope, timeline and a fixed price in two working days.' },
		{
			title: 'Design, then build',
			blurb: 'A live preview link from the first week.',
			packs: ['Launch', 'Brand + Site', 'Web app'] // names from `packages`
		},
		{
			title: 'Launch and handover',
			blurb: 'The code, domain and accounts are yours, with notes.',
			packs: ['Care']
		}
	]
};

/* ---- WHY (screen 06) ----------------------------------------
   The agencies argument, on the home page: the receipt (its figures
   and story are in `versus` below, shared with /agencies), each
   charge against an agency paired with what you get here instead,
   and the close. The long read stays at /agencies. No charge
   rests on Agni being a contractor now: Agni isn't. */
export const why = {
	// the premise, over the whole screen
	eyebrow: 'Why not work with an agency?',
	instead: 'How I work instead',
	// who each line of a pair is about
	sides: { agency: 'An agency', here: 'Junesforge' },
	pairs: [
		{
			charge: 'The people in the pitch are not the people on the job.',
			answer: 'You talk to the maker.',
			blurb: 'No account manager relaying your feedback. The person on the call does the work.'
		},
		{
			charge: 'Your website is outsourced.',
			answer: 'Design and code in one head.',
			blurb: 'No handoff between a designer and a developer, so nothing gets lost.'
		},
		{
			charge: 'You cannot see who you are hiring.',
			answer: 'You see exactly who you’re hiring.',
			blurb: 'The work above is mine. What I make for you is yours: the code, the domain, every account.'
		}
	],
	more: { label: 'Read the whole argument', href: '/agencies' }
};

/* ---- 08 · QUESTIONS (with who is behind it) ----------------- */
export const faq = {
	heading: 'Questions',
	lede: 'Anything else, ask me directly.',
	// "Who is behind it", now a signature under the Email me button.
	// REVIEW: Agni will go over all the wording later.
	who: {
		label: 'Who is behind it',
		photo: null, // REVIEW: a real photo does more here than anything else on the page
		body: [
			'I am Agni. I spent four years at Juniper Networks building internal AI tools, including a language model for network engineers.',
			'Before that I studied computer engineering at MIT Manipal and edited the student media body, MTTN, with 150 writers, artists and photographers.'
		],
		link: { label: 'Agnifico [Personal Portfolio]', href: 'https://agnifico.vercel.app/' }
	},
	items: [
		{
			q: 'Should I hire an agency instead?',
			a: 'Sometimes. Running a national TV campaign, fifty deliverables a month, or crores in media spend? Hire one: the good ones exist, mostly at the very top, and they earn their fee. For a brand, a website or a product built properly, you do not need five layers of people. You need the one doing the work.'
		},
		{
			q: 'How much does a website cost?',
			a: 'It depends on the pages, the features and whether you need a brand first. After a short call you get a fixed quote in writing, and that is the price.'
		},
		{
			q: 'I do not have my content ready. Is that a problem?',
			a: 'No. Most clients do not. I help write and structure the copy, and I can source or create the imagery.'
		},
		{
			q: 'What do you build with?',
			a: 'A modern web stack: SvelteKit or React, three.js when something needs to be 3D, and a simple editor if you want to update content yourself.'
		},
		{
			q: 'What happens after launch?',
			a: 'Two weeks of fixes are included. After that you can take the Care plan, book changes as you need them, or hand it to anyone you like.'
		},
		{
			q: 'Do you work with clients outside India?',
			a: 'Yes. Everything runs remotely, and I keep a few hours of overlap with your working day.'
		}
	]
};

/* ---- VERSUS (/agencies) -------------------------------
   The case against the agency model, from someone who has been
   inside agencies and has been the freelancer they call. Every
   claim is first-hand or framed as what Agni saw; no agency or
   client is named, and none should be.
   REVIEW the receipt: the numbers are as Agni remembers them. */
export const versus = {
	meta: {
		title: 'Junesforge vs the agency: your agency was going to hire me anyway',
		description:
			'A lot of agencies in India sell you a name, then subcontract the work to freelancers. Hire the freelancer directly.'
	},
	hero: {
		label: 'Junesforge vs the agency',
		headline: ['Your agency', 'was going to', 'hire me anyway.'],
		lede:
			'A lot of agencies in India are a founder, a salesperson and a phone full of freelancers. You pay for the name on the invoice. The work goes to someone like me, hired on contract after you sign, for a fraction of what you paid.'
	},
	/* In the flow: one number and two bars. The story itself opens
	   on demand, in a card. REVIEW the figures: they are as Agni
	   remembers them, and the multiple and bars are worked out
	   from them. */
	receipt: {
		label: 'This happened',
		heading: 'Same project. Same person. Two prices.',
		multiple: 'the price through an agency, for the same person doing the same work',
		bars: {
			direct: 'Hiring me',
			agency: 'Hiring the agency',
			work: 'the work',
			markup: 'markup',
			fee: 'fee'
		},
		coda: 'Freelancers in India quote low to compete with agency names. Agencies hire those same freelancers and bill you as if they had a team. You pay twice for one person: once for the work, and once for the letterhead.',
		open: 'Read what happened',
		story: [
			'A client asked me to quote for a website. I pitched it at ₹80,000.',
			'Some time later an agency messaged me. They needed a website built. As the details came in, I recognised the brief. It was the same project.',
			'The agency offered me ₹1,50,000 to build it. They had told the client the developer was charging ₹2,00,000, and added their own 10% on top: ₹2,20,000 in all.'
		],
		// direct: what Agni quoted. agency: what the developer was offered,
		// what the client was told it cost, and the agency's fee on top.
		figures: { direct: 80000, paid: 150000, billed: 200000, fee: 20000 }
	},
	inside: {
		label: 'From the inside',
		heading: 'What you are actually paying for',
		items: [
			{
				title: 'The people in the pitch are not the people on the job.',
				body: 'Many small agencies are two or three founders and someone in business development. Selling is their job. They stay short-staffed on purpose, because every salary they do not pay is margin, so your project goes to whoever is free, or to whoever they hire after you sign. I have worked in these teams.'
			},
			{
				title: 'One video person. Fifteen other projects.',
				body: 'A good videographer or video editor is rare, so most agencies keep one. Your shoot joins their queue, and your edit gets whatever time is left.'
			},
			{
				title: 'Your website is outsourced.',
				body: 'Most agencies do not keep developers. They find one per project, on contract, at the lowest rate they can get. I know because I am who they call.'
			},
			{
				title: 'You cannot see who you are hiring.',
				body: 'The best designers leave small agencies fast, for in-house roles, top studios or their own practice. The portfolio you were shown was made by people who may be gone. Who gets your project is decided after you pay.'
			}
		]
	},
	proof: {
		label: 'Judge the thinking',
		heading: 'Ask an agency to show you how it thinks.',
		body: [
			'On my home page is how I see marketing: 67 functions, from the brand’s voice to its packaging to its posting schedule, wired into one integrated circuit. It is the map I work from on every project.',
			'An agency splits that map across five departments and a contractor. Here, one person holds all of it.'
		],
		link: { label: 'See the circuit', href: '/' }
	},
	fair: {
		label: 'To be fair',
		heading: 'When you should hire an agency',
		body: 'Running a national TV campaign, fifty deliverables a month, or crores in media spend? Hire one. The good ones exist, mostly at the very top, and they earn their fee. For a brand, a website or a product built properly, you do not need five layers of people. You need the one doing the work.'
	},
	close: {
		heading: ['Cut out', 'the middle.'],
		lede: 'Same work, no markup. You talk to the person building it, from the first call to launch day.',
		back: { label: 'Back to Junesforge', href: '/' }
	}
};
