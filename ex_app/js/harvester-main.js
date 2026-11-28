// SPDX-License-Identifier: AGPL-3.0-or-later
// The app's page in Nextcloud: the user's jobs, a job's form (blank or from a template) with
// its account, the recorder (the app's browser, shown and driven from here), which proposes
// the links' patterns and shows what they match, and the addresses sent to on-demand jobs (Fetch
// a URL…, or ?fetch=<address> from the Send to Harvester bookmarklet). Plain JavaScript, no
// build: Nextcloud loads it into the page AppAPI renders for the top menu.
(function () {
	'use strict'

	// The page's texts in the person's language: Nextcloud's t() and n() with the app's
	// translations (l10n/<language>.js, which AppAPI adds to the page and which registers before
	// the page is drawn, on DOMContentLoaded), English where a language or a text has none. The
	// page shows them as text, so Nextcloud neither escapes nor sanitizes them as HTML. Without
	// Nextcloud's t() (a test's page) the English text is filled in here.
	const RAW = { escape: false, sanitize: false }
	const fill = (text, vars) => vars ? text.replace(/{(\w+)}/g, (match, key) => (key in vars ? String(vars[key]) : match)) : text
	function t(text, vars) {
		return typeof window.t === 'function' ? window.t('harvester', text, vars, undefined, RAW) : fill(text, vars)
	}
	function n(one, many, count, vars) {
		return typeof window.n === 'function'
			? window.n('harvester', one, many, count, vars, RAW)
			: fill((count === 1 ? one : many).replace(/%n/g, String(count)), vars)
	}
	// A text the server sends (a source's, an option's or a template's title and help, an error):
	// translated if the app's translations have it (scripts/l10n.py collects them), as sent if not.
	const said = (text) => (text ? t(String(text)) : text)
	// A server's text with values (the schedule in words, why a job waits, the progress log, a
	// run's outcome, the recorder's warnings): the English text, and its template (harvester.l10n:
	// {text, params} or a count's {text, plural, count, params}, a list {list, kind}), translated
	// here and filled with its values as text; a value may be a template of its own. Without a
	// template (a log line older than templates, an error) the text is shown as it came.
	function rendered(template) {
		if (template === null || typeof template !== 'object') return String(template ?? '')
		if (Array.isArray(template.list)) return joined(template.list.map(rendered), template.kind)
		const vars = {}
		for (const [name, value] of Object.entries(template.params || {})) vars[name] = rendered(value)
		return 'plural' in template ? n(template.text, template.plural, Number(template.count), vars) : t(template.text, vars)
	}
	const shown = (text, template) => (template && typeof template === 'object' ? rendered(template) : (text ?? ''))
	// A list in the person's language ("Monday and Thursday", "3 downloaded, 1 skipped"); in English
	// where the app has no translations of it (the page's words stay English there too).
	function joined(items, kind) {
		const language = t('Monday') !== 'Monday' ? document.documentElement.lang || 'en' : 'en'
		try {
			return new Intl.ListFormat(language, { type: kind === 'unit' ? 'unit' : 'conjunction' }).format(items)
		} catch (e) {
			return items.join(', ')
		}
	}
	// The proxy's name as the admin set it, or the default's words in the person's language.
	const proxyName = (name) => (!name || name === 'the proxy' ? t('the proxy') : name)

	const API = OC.generateUrl('/apps/app_api/proxy/harvester/api')
	// The recorder's WebSocket goes to HaRP directly (AppAPI's PHP proxy has none).
	const RECORDER = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${OC.webroot || ''}/exapps/harvester/ws/record`
	const VIEWPORT = { width: 1280, height: 800 }
	const BLANK = { name: '', source: 'site', target: '/Harvester', schedule: '0 6 * * *', options: {}, tags: [], enabled: true }
	// Usual schedules, offered below the job's schedule (cron, in the job's time zone); made when
	// shown, once the translations are there.
	const SCHEDULES = () => [
		{ value: '*/15 * * * *', label: t('Every 15 minutes') },
		{ value: '*/30 * * * *', label: t('Every 30 minutes') },
		{ value: '0 * * * *', label: t('Hourly') },
		{ value: '0 */6 * * *', label: t('Every 6 hours') },
		{ value: '0 6 * * *', label: t('Daily 06:00') },
		{ value: '0 6 * * 1-5', label: t('Weekdays 06:00') },
		{ value: '0 6 * * 1', label: t('Mondays 06:00') },
		{ value: '0 6 1 * *', label: t('Monthly, the 1st') },
	]
	// A new job's schedule runs in the person's time zone (an IANA name, as the server takes it).
	const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
	let sources = []
	let presets = []
	// What a job's button met (a refused Stop, say), shown in its row once the list is drawn again.
	const notices = {}
	// Harvester's page in Nextcloud, which the bookmarklet opens with ?fetch=<the page's address>.
	const PAGE = `${location.origin}${OC.generateUrl('/apps/app_api/embedded/harvester/harvester')}`
	// Whether a job runs only when sent an address (no schedule), and whether its source has one.
	const onDemand = (job) => !job.schedule
	const addressOf = (source) => (sources.find((s) => s.name === source) || {}).address || ''
	// The options of a new job of the source whose address is the one given (a website's: its
	// recipe's listing).
	const withAddress = (source, url) => addressOf(source) === 'recipe'
		? { recipe: JSON.stringify({ start: url }, null, 2) }
		: { [addressOf(source)]: url }
	// The job's own address, if it has one (an on-demand job's may be empty: each fetch brings one).
	function ownAddress(job) {
		// The jobs' list has it from the server, without the options (GET /jobs?brief=1).
		if (!job.options) return String(job.address || '').trim()
		const option = addressOf(job.source)
		if (option !== 'recipe') return String(job.options[option] || '').trim()
		try {
			return String(JSON.parse(job.options.recipe || '{}').start || '').trim()
		} catch (e) {
			return ''
		}
	}

	async function api(method, path, body, headers = {}) {
		const response = await fetch(API + path, {
			method,
			headers: { requesttoken: OC.requestToken, 'Content-Type': 'application/json', ...headers },
			body: body === undefined ? undefined : JSON.stringify(body),
		})
		const data = await response.json().catch(() => ({}))
		if (!response.ok) {
			const detail = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join(', ') : data.detail
			const error = new Error(said(detail) || response.statusText)
			// The fields a refusal names (FastAPI's checks: ["body", field, …], an option's key
			// after "options"), and its text as sent (an option's refusal starts with its title).
			error.fields = Array.isArray(data.detail)
				? data.detail.map((d) => (d.loc || [])[1] === 'options' ? d.loc[2] : (d.loc || [])[1]).filter((name) => typeof name === 'string')
				: []
			error.sent = typeof data.detail === 'string' ? data.detail : ''
			throw error
		}
		return data
	}

	// The page's one live region, outside the views it draws (each would be a new region, which
	// screen readers do not announce): what happened that the person did not just do.
	let announcer = null
	function announce(text) {
		if (!announcer || !announcer.isConnected) {
			announcer = document.createElement('div')
			announcer.setAttribute('aria-live', 'polite')
			announcer.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap'
			document.body.append(announcer)
		}
		// Emptied first, so that the same text again is announced again.
		announcer.textContent = ''
		setTimeout(() => { announcer.textContent = text }, 50)
	}

	function el(tag, attributes = {}, ...children) {
		const node = document.createElement(tag)
		for (const [key, value] of Object.entries(attributes)) {
			if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
			else if (key === 'text') node.textContent = value
			else node.setAttribute(key, value)
		}
		node.append(...children)
		return node
	}

	// A question before an action (Delete, Leave), in the page as Nextcloud's dialogs look: a
	// modal <dialog> (the keyboard stays in it, Escape is No), its question its name. Resolves
	// whether the person chose yes (label: the action; destructive: red, and No has the focus).
	function ask(question, label, destructive = false) {
		return new Promise((resolve) => {
			const text = el('p', { id: 'harvester-ask-text', text: question })
			const yes = el('button', { type: 'button', class: destructive ? 'error' : 'primary', text: label })
			const no = el('button', { type: 'button', text: t('Cancel') })
			const dialog = el('dialog', { class: 'harvester-dialog', 'aria-labelledby': text.id }, text, el('div', { class: 'harvester-dialog-buttons' }, no, yes))
			const opener = document.activeElement
			const end = (answer) => {
				dialog.close()
				dialog.remove()
				if (opener && opener.isConnected) opener.focus()
				resolve(answer)
			}
			yes.addEventListener('click', () => end(true))
			no.addEventListener('click', () => end(false))
			dialog.addEventListener('cancel', (event) => { event.preventDefault(); end(false) })
			;(document.getElementById('harvester') || document.body).append(dialog)
			dialog.showModal()
			;(destructive ? no : yes).focus()
		})
	}
	window.__harvesterAsk = ask

	// A sign beside a text (✓ passed): shown, not read out, and no part of the translated text.
	const glyph = (sign) => (sign ? el('span', { class: 'harvester-glyph', 'aria-hidden': 'true', text: `${sign} ` }) : '')

	// A field with its name; its help below it, outside the label (which would make it part of
	// the field's name) and its description. A required field's name is marked (CSS).
	let fieldHelps = 0
	function field(label, input, help) {
		const box = el('label', { class: 'harvester-field' }, el('span', { text: label }), input)
		if (!help) return box
		fieldHelps += 1
		const note = el('small', { class: 'harvester-field-help', id: `harvester-help-${fieldHelps}`, text: help })
		input.setAttribute('aria-describedby', note.id)
		return el('div', { class: 'harvester-field-box' }, box, note)
	}

	// A size given in a unit (bytes, KB, MB, GB) in the largest unit it fills: 1500000 bytes is
	// "= 1.5 MB". Shown in units of 1000, as the progress log gives the files' sizes, so a limit
	// reads as the sizes it is compared with; the option's own unit is the server's, which counts
	// an option's MB as 1024 × 1024 bytes (4096 MB is "≈ 4.3 GB").
	const SIZE_UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB']
	function sizeHint(value, unit) {
		const number = Number(value)
		if (value === '' || !Number.isFinite(number) || number < 0) return ''
		let bytes = number * 1024 ** Math.max(0, SIZE_UNITS.indexOf(unit))
		let index = 0
		while (bytes >= 1000 && index < SIZE_UNITS.length - 1) {
			bytes /= 1000
			index += 1
		}
		const rounded = Math.round(bytes * 10) / 10
		return `${rounded === bytes ? '=' : '≈'} ${rounded.toLocaleString()} ${SIZE_UNITS[index]}`
	}
	window.__harvesterSizeHint = sizeHint

	// Each source's icon (24 × 24, drawn in the text's colour): a globe, an envelope, a feed, a
	// play button, a picture, a cloud, a tag.
	const ICONS = {
		site: [['circle', { cx: 12, cy: 12, r: 9 }], ['ellipse', { cx: 12, cy: 12, rx: 4, ry: 9 }], ['path', { d: 'M3 12h18M5 7h14M5 17h14' }]],
		mail: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }], ['path', { d: 'M3 7l9 6 9-6' }]],
		feed: [['circle', { cx: 6, cy: 18, r: 1.5 }], ['path', { d: 'M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14' }]],
		media: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 3 }], ['path', { d: 'M10 9l5 3-5 3z' }]],
		gallery: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }], ['circle', { cx: 9, cy: 9, r: 1.5 }], ['path', { d: 'M4 18l5-5 4 4 3-3 4 4' }]],
		remote: [['path', { d: 'M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 9.1 4.5 4.5 0 0 0 7 18z' }]],
		releases: [['path', { d: 'M3 12V4h8l10 10-8 8z' }], ['circle', { cx: 7.5, cy: 7.5, r: 1.5 }]],
	}
	function icon(source) {
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
		for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'harvester-icon', 'aria-hidden': 'true' })) {
			svg.setAttribute(name, String(value))
		}
		for (const [tag, attributes] of ICONS[source] || ICONS.site) {
			const shape = document.createElementNS('http://www.w3.org/2000/svg', tag)
			for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, String(value))
			svg.append(shape)
		}
		return svg
	}

	// A file for the person to keep, made here (a recipe file): the browser saves it.
	function download(name, text) {
		const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
		const link = el('a', { href: url, download: name })
		document.body.append(link)
		link.click()
		link.remove()
		setTimeout(() => URL.revokeObjectURL(url), 1000)
	}

	// The largest recipe file the server reads (recipe_file.MAX_BYTES): a larger one is no recipe.
	const RECIPE_FILE_BYTES = 256000

	// A job's form filled from a recipe file's text (an imported file, or a template of the
	// person's): the server checks it as Save would, and nothing is saved until Save.
	async function fromRecipe(root, text) {
		renderForm(root, null, await api('POST', '/recipes/import', { text }))
	}

	function when(timestamp) {
		return timestamp ? new Date(timestamp * 1000).toLocaleString() : t('never')
	}

	// The host of the innermost frame a step acts in ("" for a frame without an address of its own).
	function frameHost(step) {
		const frames = Array.isArray(step.frame) ? step.frame : []
		try {
			return frames.length && frames[frames.length - 1].url ? new URL(frames[frames.length - 1].url).hostname : ''
		} catch (e) {
			return ''
		}
	}

	function describe(step) {
		const action = describeAction(step)
		return step.frame && step.frame.length ? t('{action} ⧉ in frame {host}', { action, host: frameHost(step) || t('(no address)') }) : action
	}

	// Clicks whose text reads like a consent banner's button: a banner shows on the first visit,
	// often not on the job's later ones, so the panel suggests making them optional (never on its own).
	const CONSENT = /^(?:ok(?:ay)?|got it|agree|i agree|accept(?: all)?(?: cookies)?|allow(?: all)?(?: cookies)?|akzeptieren|alle akzeptieren|alles akzeptieren|zustimmen|alle zulassen|einverstanden|zgadzam się|akceptuj(?:ę)?(?: wszystkie)?|accepter(?: tout)?|tout accepter)(?=$|[\s!.,])/iu
	const looksLikeConsent = (step) => step.action === 'click' && CONSENT.test(String(step.text || '').trim())

	function describeAction(step) {
		const selector = step.selector
		if (step.action === 'goto') return t('Open {address}', { address: step.url })
		if (step.action === 'scroll') return step.rounds ? t('Scroll to load more (at most {rounds} times)', { rounds: step.rounds }) : t('Scroll to load more')
		if (step.action === 'click' && step.count === 2) return step.text ? t('Double-click “{text}”', { text: step.text }) : t('Double-click {selector}', { selector })
		if (step.action === 'click' && step.button === 'right') return step.text ? t('Right-click “{text}”', { text: step.text }) : t('Right-click {selector}', { selector })
		if (step.action === 'click') return step.text ? t('Click “{text}”', { text: step.text }) : t('Click {selector}', { selector })
		if (step.action === 'press') return selector ? t('Press {key} in {selector}', { key: step.key, selector }) : t('Press {key} on the page', { key: step.key })
		if (step.action === 'wait') {
			const values = { selector, text: step.text || '', seconds: step.timeout || 30 }
			if (step.state === 'hidden') return t('Wait up to {seconds} s for {selector} to go', values)
			return step.text ? t('Wait up to {seconds} s for {selector} with “{text}”', values) : t('Wait up to {seconds} s for {selector} to show', values)
		}
		if (step.action === 'select') return t('Choose “{choice}” in {selector}', { choice: step.label || [].concat(step.value).join(', '), selector })
		if (step.action === 'hover') return t('Hover over {selector}', { selector })
		if (step.action === 'each') {
			if (!Array.isArray(step.values)) return t('Repeat for each option of {selector}', { selector })
			return selector ? t('Repeat for each of {values} in {selector}', { values: step.values.join(', '), selector }) : t('Repeat for each of {values}', { values: step.values.join(', ') })
		}
		if (step.action === 'popup') return t('Go on in the popup it opened')
		if (step.action === 'opener') return t('Back to the page that opened the popup (once it closed)')
		if (step.action === 'mail-code') {
			const of = [step.from ? t('from {sender}', { sender: step.from }) : '', step.subject ? t('subject {subject}', { subject: step.subject }) : ''].filter(Boolean).join(', ')
			return of ? t('Type the code from e-mail ({of}) into {selector}', { of, selector }) : t('Type the code from e-mail into {selector}', { selector })
		}
		if (step.action === 'ask-code') return t('Ask you for the code from {label} and type it into {selector}', { label: step.label, selector })
		if (step.action === 'approve') return t('Wait for your approval: {label}', { label: step.label })
		if (step.action === 'handover') return t('Hand the page over to you: {label}', { label: step.label })
		if (step.credential === 'totp') return t('Fill in the current one-time code ({selector})', { selector })
		if (step.credential) return t('Fill in the account’s {credential} ({selector})', { credential: credentialName(step.credential), selector })
		return t('Fill in “{value}” ({selector})', { value: step.value, selector })
	}

	// Fill steps whose own value sits in what looks like a password's field (#pw, [type=password],
	// a name with pass or pwd): a password written into the recipe before the recorder knew such
	// fields. The same check as the app's (recipe.PASSWORD_FIELD); the value is never shown.
	const PASSWORD_FIELD = /pass|pwd|(?<![a-z])pw(?![a-z])/i
	function leakedPasswords(recipe) {
		const steps = recipe && Array.isArray(recipe.steps) ? recipe.steps : []
		return steps.flatMap((step, index) => step && step.action === 'fill' && !step.credential && step.value
			&& PASSWORD_FIELD.test(String(step.selector || ''))
			? [t('Step {number} fills a value of its own into {selector}, which looks like a password field: mark it as the account’s password in the recorder’s Steps (and change the password if the recipe was shared).', { number: index + 1, selector: step.selector })]
			: [])
	}

	// What everyone's jobs and recordings hold now, without whose: "Runners 2/2 · Browsers 3/3
	// (2 jobs, 1 recording) · 3 queued". Empty when the app did not say.
	function statusText(status) {
		if (!status || !status.runners || !status.browsers) return ''
		const { runners, browsers } = status
		const open = browsers.jobs + browsers.recordings
		const held = [browsers.jobs ? n('%n job', '%n jobs', browsers.jobs) : '', browsers.recordings ? n('%n recording', '%n recordings', browsers.recordings) : ''].filter(Boolean).join(', ')
		const values = { busy: runners.busy, runners: runners.total, open, browsers: browsers.total, held, queued: status.queued }
		return held
			? t('Runners {busy}/{runners} · Browsers {open}/{browsers} ({held}) · {queued} queued', values)
			: t('Runners {busy}/{runners} · Browsers {open}/{browsers} · {queued} queued', values)
	}

	// known: what the caller has already (the progress log's poll: the queue's status).
	async function renderJobs(root, known = {}) {
		// Another view opened while the list was asked for (Edit, say) stays: the list is not drawn.
		const view = root.firstChild
		const [jobs, status] = await Promise.all([
			api('GET', '/jobs?brief=1'),
			known.status ? known.status : api('GET', '/status').catch(() => null),
		])
		if (root.firstChild !== view) return
		// A job's button: off until its answer, which (or its error, beside the job) the list
		// drawn again shows; a run that ended just before Stop, say, is refused with a reason.
		const act = (job, path, method = 'POST') => async (event) => {
			event.currentTarget.disabled = true
			try {
				await api(method, `/jobs/${job.id}${path}`)
			} catch (e) {
				notices[job.id] = e.message
			}
			await show(root)
		}
		// On a phone each row is a card: its cells one below the other, each with its column's name
		// (data-label), the actions on a line of their own.
		const columns = [t('Job'), t('Folder'), t('Schedule'), t('Tags'), t('Last run')]
		const table = el('table', { class: 'harvester-jobs' },
			el('thead', {}, el('tr', {}, ...columns.map((h) => el('th', { text: h })), el('th', {}, el('span', { class: 'harvester-hidden', text: t('Actions') })))))
		const body = el('tbody', {})
		for (const job of jobs) {
			const state = job.running && job.asking ? 'asking' : job.running ? (job.paused ? 'held' : 'running') : job.queued ? 'queued' : job.last_status || 'never'
			const label = { asking: t('Needs you'), running: t('Running'), held: t('Paused'), queued: t('Queued'), ok: t('OK'), failed: t('Failed'), auth: t('Sign-in refused'), challenge: t('Needs you'), changed: t('Changed'), never: t('Not run yet') }[state] || state
			body.append(el('tr', {},
				el('td', { class: 'harvester-with-icon', title: said((sources.find((x) => x.name === job.source) || {}).title) || job.source },
					icon(job.source), el('strong', { text: job.name }),
					// Not "paused": that is a running job held by Pause.
					job.enabled ? '' : el('span', { class: 'harvester-chip', text: t('off'), title: t('Not enabled: runs only with Run now') })),
				el('td', { class: 'harvester-muted', 'data-label': columns[1], text: job.target }),
				el('td', { 'data-label': columns[2] }, onDemand(job)
					? el('span', { class: 'harvester-chip harvester-on-demand', text: t('On demand'), title: t('No schedule: runs when you send it an address') })
					: el('code', { text: job.schedule }),
				job.once ? el('span', { class: 'harvester-chip', text: t('once'), title: t('Deleted after a run that went through; its files stay') }) : ''),
				el('td', { 'data-label': columns[3] }, ...job.tags.map((tag) => el('span', { class: 'harvester-chip', text: tag }))),
				el('td', { 'data-label': columns[4] },
					el('span', { class: `harvester-status harvester-status-${state}`, text: label }),
					el('div', {
						class: 'harvester-muted harvester-message',
						'data-job-message': String(job.id),
						text: job.running ? shown(job.waiting, job.waiting_l10n) || t('Starting')
							: job.queued ? shown(job.waiting, job.waiting_l10n) || t('Waiting for its site or a free runner')
								: job.last_run ? `${when(job.last_run)} · ${shown(job.last_message, job.last_message_l10n)}` : '',
					}),
					notices[job.id] ? el('div', { class: 'harvester-error harvester-message', role: 'alert', text: notices[job.id] }) : '',
					state === 'asking' ? askingBox(root, job) : '',
					fetchList(job, act)),
				el('td', { class: 'harvester-actions' },
					state === 'challenge' ? el('button', { class: 'primary', text: t('Continue in the browser'), onclick: () => openSession(root, job) }) : '',
					// The site seems to have changed: its recipe walked again, without downloads
					// (the progress log tells what each level found); or picked anew in its form.
					state === 'changed' ? el('button', { class: 'primary', text: t('Test the recipe'), title: t('Walk the recipe as a run would, downloading nothing: the progress log says what each level finds'), onclick: act(job, '/test') }) : '',
					// While it runs: pause (or resume) and stop instead of Run now; a stopped run
					// keeps what it saved, and the next run goes on from there.
					...(job.running
						? [
							el('button', { text: job.paused ? t('Resume') : t('Pause'), onclick: act(job, job.paused ? '/resume' : '/pause') }),
							el('button', { text: t('Stop'), onclick: act(job, '/stop') }),
						]
						: [onDemand(job) && !ownAddress(job) ? ''
							: job.queued
								? el('button', { text: t('Run now'), disabled: '', title: t('Queued already: it runs once its turn comes') })
								: el('button', { text: t('Run now'), onclick: act(job, '/run') })]),
					onDemand(job) ? el('button', { text: t('Fetch a URL…'), 'aria-expanded': 'false', onclick: (event) => fetchForm(event.currentTarget, job) }) : '',
					el('button', { text: t('Files'), title: t('The files the job saved, with their tags or labels'), onclick: () => renderJobFiles(root, job) }),
					el('button', { text: t('Edit'), onclick: (event) => editJob(root, job, event.currentTarget) }),
					el('button', {
						class: 'error',
						text: t('Delete'),
						onclick: async (event) => {
							const button = event.currentTarget
							if (await ask(t('Delete {name}? The files it downloaded stay.', { name: job.name }), t('Delete'), true)) act(job, '', 'DELETE')({ currentTarget: button })
						},
					}))))
		}
		// Shown once: the next drawing of the list is without them.
		for (const id of Object.keys(notices)) delete notices[id]
		table.append(body)
		// Everyone's load, so a job that waits is understood; updated by the progress log's polls.
		const load = el('p', { class: 'harvester-muted harvester-load', title: t('All people’s jobs and recordings'), text: statusText(status) })
		root.replaceChildren(
			el('div', { class: 'harvester-header' },
				el('div', {},
					el('h2', { text: 'Harvester' }),
					el('p', { class: 'harvester-muted', text: t('Fetches files from websites into your folders on a schedule, and tags them.') })),
				el('div', { class: 'harvester-header-buttons' },
					adminSettings(),
					el('button', { text: t('Library'), title: t('Harvester’s private library: the files of the jobs that save there'), onclick: () => renderLibrary(root) }),
					el('button', { class: 'primary', text: t('New job'), onclick: () => renderStart(root) }))),
			load,
			jobs.length ? table : el('div', { class: 'harvester-empty' },
				el('p', { text: t('No jobs yet.') }),
				el('p', { class: 'harvester-muted', text: t('A job fetches the files of one site: record it in the browser, or start from a template.') })),
			jobs.length ? progressPanel(root, jobs) : '',
			sendHelp())
	}

	// A job's form with its options, which the list does not have: asked for as the form opens.
	async function editJob(root, job, button) {
		button.disabled = true
		try {
			renderForm(root, await api('GET', `/jobs/${job.id}`))
		} catch (e) {
			notices[job.id] = e.message
			await show(root)
		}
	}

	// What a running job asks its person (harvester.needs): the code from their phone, typed here
	// and sent to the run (never kept), or their approval in an app, before the time shown.
	function askingBox(root, job) {
		const asking = job.asking
		const until = new Date(asking.until * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
		if (asking.kind !== 'code') {
			return el('p', { class: 'harvester-asking', text: `${t('{label}: approve it on your phone or in the app. The job goes on once the site shows it went through.', { label: asking.label })} ${t('The job waits for it until {time}.', { time: until })}` })
		}
		const input = el('input', { class: 'harvester-code', autocomplete: 'one-time-code', spellcheck: 'false', maxlength: '64', 'aria-label': t('Enter the code from {label}', { label: asking.label }) })
		const note = el('small', { class: 'harvester-muted', text: t('The job waits for it until {time}.', { time: until }) })
		const form = el('form', {
			class: 'harvester-asking',
			onsubmit: async (event) => {
				event.preventDefault()
				if (!input.value.trim()) return
				form.querySelector('button').disabled = true
				try {
					await api('POST', `/jobs/${job.id}/code`, { code: input.value.trim() })
					input.value = ''
					note.textContent = t('Sent: the job goes on.')
				} catch (e) {
					note.textContent = e.message
					form.querySelector('button').disabled = false
				}
			},
		}, el('label', {}, el('span', { text: t('Enter the code from {label}', { label: asking.label }) }), input),
		el('button', { class: 'primary', type: 'submit', text: t('Send') }), note)
		return form
	}

	// An on-demand job's waiting addresses below its message, oldest first: the one being fetched
	// (Stop ends it), the others each with Cancel.
	function fetchList(job, act) {
		if (!(job.fetches || []).length) return ''
		return el('ul', { class: 'harvester-fetches', 'aria-label': t('Addresses {name} waits to fetch', { name: job.name }) },
			...job.fetches.map((fetch) => el('li', {},
				el('code', { text: fetch.url }),
				fetch.running
					? el('span', { class: 'harvester-muted', text: ` ${t('fetching')}` })
					: el('button', { class: 'harvester-tertiary', text: t('Cancel'), 'aria-label': t('Cancel the fetch of {address}', { address: fetch.url }), onclick: act(job, `/fetch/${fetch.id}`, 'DELETE') }))))
	}

	// Fetch a URL…: a row below the job's with the address to fetch; Fetch queues it (checked
	// first, as the job's source checks its own) and draws the list again.
	function fetchForm(button, job) {
		const row = button.closest('tr')
		const open = row.nextElementSibling && row.nextElementSibling.classList.contains('harvester-fetch-row')
		if (open) {
			row.nextElementSibling.remove()
			button.setAttribute('aria-expanded', 'false')
			return
		}
		button.setAttribute('aria-expanded', 'true')
		const root = button.closest('#harvester')
		const input = el('input', { type: 'url', required: '', placeholder: t('https://…'), 'aria-label': t('The address {name} fetches', { name: job.name }), spellcheck: 'false' })
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const form = el('form', {
			class: 'harvester-fetch',
			onsubmit: async (event) => {
				event.preventDefault()
				error.textContent = ''
				try {
					await sendTo(job, input.value)
				} catch (e) {
					error.textContent = e.message
					return
				}
				show(root)
			},
		},
		input,
		el('button', { class: 'primary', type: 'submit', text: t('Fetch') }),
		el('button', { type: 'button', text: t('Cancel'), onclick: () => fetchForm(button, job) }))
		row.after(el('tr', { class: 'harvester-fetch-row' }, el('td', { colspan: '6' }, form,
			el('small', { class: 'harvester-muted', text: t('Fetched in place of the job’s own address, for this run alone; files it fetched before are not fetched again.') }), error)))
		input.focus()
	}

	// Queues the address for the on-demand job; the error says why it was refused.
	async function sendTo(job, url) {
		const answer = await api('POST', `/jobs/${job.id}/fetch`, { url: url.trim() })
		if (!answer.new) notices[job.id] = t('That address waits to be fetched already.')
		return answer
	}

	// Send to Harvester: a bookmarklet that opens this page with the page one is on (?fetch=).
	function sendHelp() {
		const code = `javascript:void window.open('${PAGE}?fetch='+encodeURIComponent(location.href))`
		return el('details', { class: 'harvester-send' },
			el('summary', { text: t('Send to Harvester from any page') }),
			el('p', { text: t('Drag this link to your bookmarks bar. On a page with a video, gallery, feed or files, click the bookmark: Harvester opens and asks which on-demand job fetches the page (or makes a new one from it).') }),
			el('a', {
				class: 'harvester-bookmarklet',
				href: code,
				title: t('Drag it to your bookmarks bar'),
				// Nextcloud's page runs no script from a link: here it is only dragged.
				onclick: (event) => event.preventDefault(),
			}, t('Send to Harvester')))
	}

	// The page opened with ?fetch=<address> (the bookmarklet): which on-demand job fetches it, or
	// a new job of a source with an address, filled with it.
	async function renderSend(root, url) {
		const jobs = (await api('GET', '/jobs?brief=1')).filter((job) => onDemand(job) && addressOf(job.source))
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const select = el('select', { 'aria-label': t('On-demand job') },
			...jobs.map((job) => el('option', { value: String(job.id), text: `${job.name} (${job.target})` })))
		const fetchButton = el('button', {
			class: 'primary',
			text: t('Fetch'),
			onclick: async () => {
				fetchButton.disabled = true
				error.textContent = ''
				try {
					await sendTo(jobs.find((job) => String(job.id) === select.value), url)
				} catch (e) {
					error.textContent = e.message
					fetchButton.disabled = false
					return
				}
				show(root)
			},
		})
		// A new job: one card per source with an address, its form filled with this one.
		let host = ''
		try {
			host = new URL(url).hostname
		} catch (e) { /* not an address: the server says so on Fetch */ }
		const kinds = sources.filter((source) => source.address).map((source) => el('button', {
			class: 'harvester-with-icon',
			onclick: () => renderForm(root, null, { ...BLANK, name: host, source: source.name, schedule: '', options: withAddress(source.name, url) }, url),
		}, icon(source.name), el('span', { text: said(source.title) })))
		root.replaceChildren(
			el('div', { class: 'harvester-header' },
				el('div', {}, el('h2', { text: t('Send to Harvester') }), el('p', {}, el('code', { class: 'harvester-sent', text: url }))),
				el('button', { text: t('Back to the jobs'), onclick: () => show(root) })),
			jobs.length
				? el('div', { class: 'harvester-card' }, field(t('Fetch it with'), select, t('An on-demand job: the address takes the place of its own, for this run alone.')), fetchButton, error)
				: el('p', { class: 'harvester-muted', text: t('No on-demand job yet: make one from this address.') }),
			el('div', { class: 'harvester-card' },
				el('h3', { text: t('New job from this address') }),
				el('div', { class: 'harvester-send-kinds' }, ...kinds)))
		;(jobs.length ? fetchButton : root.querySelector('.harvester-send-kinds button')).focus()
	}

	// The jobs' progress log: what the runs do, live while one runs, of all jobs or of one.
	// Polled, often while a job runs or waits its turn (every 2 seconds, else 30); a run that is
	// queued, starts or ends redraws the list (its states and messages change). Not while the
	// page is hidden (another tab, a minimized window): polled at once when it shows again.
	// The lines shown so far, kept while the page is open: the list drawn again (a run that starts
	// or ends) shows them at once and asks only for the newer ones.
	const logKept = { job: null, after: 0, entries: [] }
	function progressPanel(root, jobs) {
		const select = el('select', { 'aria-label': t('Job') },
			el('option', { value: '', text: t('All jobs') }),
			...jobs.map((job) => el('option', { value: String(job.id), text: job.name })))
		try {
			const kept = localStorage.getItem('harvester-log-job') || ''
			if (jobs.some((job) => String(job.id) === kept)) select.value = kept
		} catch (e) { /* no storage: all jobs */ }
		// A log, not announced line by line (a run writes many): its errors and outcomes are. The
		// role is the box's: on the list itself it would take the list's, and its lines none.
		const list = el('ol', { class: 'harvester-log-list' })
		const box = el('div', { class: 'harvester-log', role: 'log', 'aria-live': 'off', 'aria-label': t('Progress') }, list)
		const panel = el('section', { class: 'harvester-progress' },
			el('div', { class: 'harvester-progress-head' }, el('h3', { text: t('Progress') }), select), box)
		let after = 0
		let timer = null
		let busy = false
		const keep = (entries) => {
			logKept.job = select.value
			logKept.entries = [...logKept.entries, ...entries].slice(-300)
			logKept.after = after
		}
		const running = jobs.filter((job) => job.running).map((job) => job.id)
		const queued = jobs.filter((job) => job.queued && !job.running).map((job) => job.id)
		// The jobs whose runs wait for their person (a code): the list is drawn again when they change.
		const asking = jobs.filter((job) => job.running && job.asking).map((job) => job.id)
		// The on-demand jobs' waiting addresses, as the log's polls give them (by job, in order).
		const sorted = (fetches) => JSON.stringify(Object.keys(fetches).sort().map((id) => [id, fetches[id]]))
		const fetches = sorted(Object.fromEntries(jobs.filter((job) => (job.fetches || []).length).map((job) => [String(job.id), job.fetches.map((fetch) => fetch.id)])))
		const clock = (at) => {
			const date = new Date(at * 1000)
			return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString() : date.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
		}
		const line = (entry) => el('li', { class: `harvester-log-${entry.level}` },
			el('time', { text: clock(entry.at) }),
			select.value ? '' : el('span', { class: 'harvester-log-job', text: entry.name }),
			el('span', { class: 'harvester-log-text', text: shown(entry.message, entry.message_l10n) },
				// The job's browser's picture of the failed step (or of the page asking for a
				// person): kept for its newest failure only, so an older line's may be gone.
				entry.shot ? el('button', {
					type: 'button',
					class: 'harvester-tertiary',
					text: t('Show what the browser saw'),
					onclick: () => showShot(root, jobs.find((job) => job.id === entry.job) || { id: entry.job, name: entry.name }),
				}) : ''))
		async function poll() {
			if (!document.body.contains(panel)) {
				document.removeEventListener('visibilitychange', woken)
				return
			}
			clearTimeout(timer)
			timer = null
			if (document.hidden) return
			busy = true
			try {
				const before = after
				const data = await api('GET', `/log?after=${after}${select.value ? `&job=${select.value}` : ''}`)
				// Another view opened while the log was asked for (a job's form): it is not replaced.
				if (!document.body.contains(panel)) return
				if (data.lines.length) after = data.lines[data.lines.length - 1].id
				keep(data.lines)
				const waiting = (data.queued || []).filter((id) => !data.running.includes(id))
				if (String(data.running) !== String(running) || String(waiting) !== String(queued) || sorted(data.fetches || {}) !== fetches
					|| String(data.asking || []) !== String(asking)) {
					show(root, { status: data.status })
					return
				}
				const load = root.querySelector('.harvester-load')
				if (load && data.status) load.textContent = statusText(data.status)
				// Why a queued job waits (its place, a runner, its site), or a running one (a browser).
				for (const [id, reason] of Object.entries(data.waiting || {})) {
					const message = root.querySelector(`[data-job-message="${id}"]`)
					if (message) message.textContent = shown(reason, (data.waiting_l10n || {})[id])
				}
				const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 24
				// Not the lines of before, which the first answer brings.
				if (before) {
					const told = data.lines.filter((entry) => ['error', 'done'].includes(entry.level))
						.map((entry) => `${entry.name}: ${shown(entry.message, entry.message_l10n)}`)
					if (told.length) announce(told.join('. '))
				}
				for (const entry of data.lines) {
					list.append(line(entry))
					const message = root.querySelector(`[data-job-message="${entry.job}"]`)
					if (message && running.includes(entry.job) && !(data.waiting || {})[entry.job]) message.textContent = shown(entry.message, entry.message_l10n)
				}
				while (list.children.length > 300) list.firstChild.remove()
				if (!list.children.length) list.append(el('li', { class: 'harvester-muted', text: t('No runs yet.') }))
				else if (data.lines.length && list.firstChild.classList.contains('harvester-muted')) list.firstChild.remove()
				if (stick) box.scrollTop = box.scrollHeight
			} catch (e) { /* tried again below */ } finally { busy = false }
			timer = setTimeout(poll, running.length || queued.length ? 2000 : 30000)
		}
		// Shown again: polled at once, unless a poll is under way (it sets the next).
		function woken() {
			if (!document.hidden && !busy) poll()
		}
		document.addEventListener('visibilitychange', woken)
		select.addEventListener('change', () => {
			try { localStorage.setItem('harvester-log-job', select.value) } catch (e) { /* not kept */ }
			clearTimeout(timer)
			after = 0
			logKept.entries = []
			logKept.job = select.value
			list.replaceChildren()
			poll()
		})
		// The lines the list showed before it was drawn again, of the same job (or all).
		if (logKept.job === select.value) {
			after = logKept.after
			list.append(...logKept.entries.map(line))
			requestAnimationFrame(() => { list.scrollTop = list.scrollHeight })
		} else {
			logKept.entries = []
		}
		// The first poll once the panel is on the page (it is returned before it is added).
		setTimeout(poll, 0)
		return panel
	}

	// A new job: blank (recorded in the browser) or from a template with its parameters.
	function renderStart(root) {
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const cards = presets.map((preset) => {
			const inputs = {}
			const fields = Object.entries(preset.parameters).map(([name, spec]) => {
				inputs[name] = el('input', { value: spec.default, spellcheck: 'false' })
				const row = field(said(spec.title), inputs[name], said(spec.description))
				if (spec.suggestions && spec.suggestions.length) inputs[name].after(suggestionChips(inputs[name], spec.suggestions))
				return row
			})
			return el('div', { class: 'harvester-card' },
				el('h3', { class: 'harvester-with-icon' }, icon(preset.source), el('span', { text: said(preset.title) })),
				el('p', { class: 'harvester-muted', text: said(preset.description) }), ...fields,
				el('button', {
					class: 'primary',
					text: t('Use this template'),
					onclick: async () => {
						try {
							const body = Object.fromEntries(Object.entries(inputs).map(([k, input]) => [k, input.value]))
							renderForm(root, null, await api('POST', `/presets/${preset.id}`, body))
						} catch (e) {
							error.textContent = e.message
						}
					},
				}))
		})
		// One card per source: a blank job of it.
		const kinds = sources.map((source) => el('div', { class: 'harvester-card harvester-kind' },
			el('h3', { class: 'harvester-with-icon' }, icon(source.name), el('span', { text: said(source.title) })),
			el('p', { class: 'harvester-muted', text: said(source.description) }),
			el('button', { class: 'primary', text: t('Start'), onclick: () => renderForm(root, null, { ...BLANK, source: source.name }) })))
		// A recipe file (Export recipe in a job's form): read here, checked by the server.
		const file = el('input', { type: 'file', accept: '.json,application/json', 'aria-label': t('Recipe file') })
		file.addEventListener('change', async () => {
			error.textContent = ''
			const chosenFile = file.files[0]
			if (!chosenFile) return
			if (chosenFile.size > RECIPE_FILE_BYTES) {
				error.textContent = t('The file is larger than a recipe ({size} KB at most).', { size: RECIPE_FILE_BYTES / 1000 })
				file.value = ''
				return
			}
			try {
				await fromRecipe(root, await chosenFile.text())
			} catch (e) {
				error.textContent = e.message
				file.value = ''
			}
		})
		const importCard = el('div', { class: 'harvester-card harvester-import' },
			el('h3', { text: t('Import a recipe') }),
			el('p', { class: 'harvester-muted', text: t('A recipe file (Export recipe in a job’s form): the job’s form opens filled in, to choose the folder and the account; nothing is saved until Save.') }),
			file)
		// The person's own templates (Save as template in a job's form), each to use or remove.
		const own = el('div', { class: 'harvester-own-templates' })
		root.replaceChildren(
			el('div', { class: 'harvester-header' },
				el('div', {}, el('h2', { text: t('New job') }), el('p', { class: 'harvester-muted', text: t('What should the job fetch?') })),
				el('button', { text: t('Back to the jobs'), onclick: () => show(root) })),
			el('div', { class: 'harvester-kinds' }, ...kinds),
			importCard,
			own,
			cards.length ? el('h3', { text: t('Templates for known sites') }) : '',
			...cards, error)
		ownTemplates(root, own, error)
		// The button that opened this view is gone: the keyboard goes on from the first choice.
		const first = root.querySelector('.harvester-kind button')
		if (first) first.focus()
	}

	// The person's own templates on the New job page: Use opens the form filled in (checked as an
	// imported file is), Remove forgets the template.
	async function ownTemplates(root, container, error) {
		let templates = []
		try {
			templates = await api('GET', '/templates')
		} catch (e) {
			error.textContent = t('Your templates could not be read: {error}', { error: e.message })
			return
		}
		container.replaceChildren()
		if (!templates.length) return
		container.replaceChildren(el('h3', { text: t('Your templates') }), ...templates.map((template) => el('div', { class: 'harvester-card harvester-own-template' },
			el('h3', { class: 'harvester-with-icon' }, icon(template.file.source), el('span', { text: template.name })),
			el('p', { class: 'harvester-muted', text: said((sources.find((s) => s.name === template.file.source) || {}).title) || template.file.source }),
			el('button', {
				class: 'primary',
				text: t('Use this template'),
				onclick: async () => {
					error.textContent = ''
					try {
						await fromRecipe(root, JSON.stringify(template.file))
					} catch (e) {
						error.textContent = e.message
					}
				},
			}),
			el('button', {
				class: 'error',
				text: t('Remove'),
				'aria-label': t('Remove the template {name}', { name: template.name }),
				onclick: async () => {
					if (!await ask(t('Remove the template {name}?', { name: template.name }), t('Remove'), true)) return
					try {
						await api('DELETE', `/templates/${template.id}`)
					} catch (e) {
						error.textContent = e.message
						return
					}
					ownTemplates(root, container, error)
				},
			}))))
	}

	// What a source's account is for, above its fields (each field says what it is used for).
	const ACCOUNT_USE = () => ({
		site: t('The recorded sign-in’s fields get the username, password and current one-time code; or a signed-in browser’s cookies instead of a sign-in.'),
		mail: t('The mailbox’s sign-in: a password, or OAuth2’s client and refresh token.'),
		remote: t('rclone’s configuration of the remote, with its passwords or tokens.'),
		releases: t('A token, for private repositories and for more requests than GitHub allows without one.'),
	})
	// A credential's name in a step's words ("Fill in the account's password").
	const credentialName = (name) => ({ username: t('username'), password: t('password') })[name] || name

	// The job's account: its fields, saved with the form's Save (or here with Save account, for
	// an existing job); an empty field keeps what is stored. Sets container.typed() (whether a
	// field holds something) and container.save(job) (stores what was typed; false: nothing).
	async function renderCredentials(container, job, source, notice = '') {
		container.replaceChildren()
		container.typed = () => false
		container.account = () => ({})
		container.save = async () => false
		if (!source.credentials.length) return
		const status = el('p', { class: 'harvester-muted', role: 'status', text: notice })
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		container.append(el('h3', { text: t('The account this job signs in with') }),
			el('p', { text: `${ACCOUNT_USE()[source.name] || t('What the job signs in with where its source asks for it.')} ${t('Stored encrypted in Nextcloud; never shown again.')}` }))
		let stored = {}
		if (job) {
			try {
				stored = await api('GET', `/jobs/${job.id}/credentials`)
			} catch (e) {
				error.textContent = t('Whether an account is stored is unknown: {error}', { error: e.message })
			}
		}
		const inputs = {}
		for (const name of source.credentials) {
			// Several lines (rclone's configuration, cookies) in a text area; secrets hidden.
			const placeholder = stored[name] ? t('(stored, leave empty to keep)') : ''
			const [title, help] = ((source.credential_help || {})[name] || [name, '']).map(said)
			inputs[name] = ['config', 'cookies', 'code_mailbox'].includes(name)
				? el('textarea', { rows: '6', class: 'harvester-recipe', placeholder, autocomplete: 'off', spellcheck: 'false', 'data-credential': name })
				: el('input', {
					type: ['password', 'token', 'secret', 'totp', 'client_secret', 'refresh_token'].includes(name) ? 'password' : 'text',
					placeholder,
					autocomplete: name === 'username' ? 'username' : 'off',
				})
			container.append(field(title, inputs[name], help))
			if (source.name === 'remote' && name === 'config') {
				// rclone's own questions instead of a configuration written elsewhere and pasted.
				const button = el('button', {
					type: 'button',
					text: t('Set up with rclone'),
					onclick: () => {
						if (!button.nextElementSibling || !button.nextElementSibling.classList.contains('harvester-wizard')) button.after(rcloneWizard(inputs[name]))
					},
				})
				container.append(button)
			}
		}
		const typed = () => Object.fromEntries(Object.entries(inputs).filter(([, input]) => input.value).map(([k, input]) => [k, input.value]))
		container.typed = () => Object.keys(typed()).length > 0
		// The fields as typed, for Try (empty: the saved job's stay).
		container.account = typed
		container.save = async (saved) => {
			const body = typed()
			if (!Object.keys(body).length) return false
			await api('PUT', `/jobs/${saved.id}/credentials`, body)
			return true
		}
		// A new job's account is stored with the job, by the form's Save.
		const button = job
			? el('button', {
				type: 'button',
				text: t('Save account'),
				onclick: async () => {
					button.disabled = true
					error.textContent = ''
					status.textContent = ''
					try {
						const done = await container.save(job)
						await renderCredentials(container, job, source, done ? t('Account saved.') : t('Nothing typed: the stored account stays.'))
					} catch (e) {
						error.textContent = e.message
						button.disabled = false
					}
				},
			})
			: el('p', { class: 'harvester-muted', text: t('Saved with the job when you press Save.') })
		container.append(error, button, status)
	}

	// The rclone wizard: the app runs `rclone config` with a configuration of its own and shows
	// rclone's questions one at a time (no terminal). The finished remote, checked as a run checks
	// it, goes into the account's field to be reviewed and saved with the job (or Save account).
	let wizardLists = 0
	function rcloneWizard(textarea) {
		const panel = el('div', { class: 'harvester-card harvester-wizard', 'aria-live': 'polite' })
		let session = null
		// The sign-in's connection, if one runs: the wizard's end ends it (and frees its browser).
		let signIn = null
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const close = () => {
			if (signIn) signIn.close()
			if (session) api('DELETE', `/rclone/wizard/${session}`).catch(() => {})
			session = null
			panel.remove()
		}
		const cancel = el('button', { type: 'button', text: t('Cancel'), onclick: close })
		// One step at a time: while rclone answers (it may take seconds), the buttons but Cancel
		// are off, so a second click does not meet "the wizard is busy".
		let busy = false
		async function step(method, path, body) {
			if (busy) return
			busy = true
			error.textContent = ''
			const buttons = [...panel.querySelectorAll('button')].filter((button) => button !== cancel && !button.disabled)
			buttons.forEach((button) => { button.disabled = true })
			try {
				render(await api(method, path, body))
			} catch (e) {
				error.textContent = e.message
				buttons.forEach((button) => { button.disabled = false })
			} finally {
				busy = false
			}
		}
		function render(view) {
			session = view.session
			if (view.done) showDone(view)
			else showQuestion(view)
		}

		async function chooseType() {
			const select = el('select', {})
			panel.replaceChildren(el('h3', { text: t('Set up with rclone') }),
				el('p', { class: 'harvester-muted', text: t('rclone asks for the remote’s settings one at a time, as “rclone config” does.') }),
				field(t('Kind of remote'), select), error,
				el('button', { type: 'button', class: 'primary', text: t('Start'), onclick: () => step('POST', '/rclone/wizard', { type: select.value }) }),
				cancel)
			try {
				for (const kind of await api('GET', '/rclone/types')) {
					select.append(el('option', { value: kind.name, text: kind.description === kind.name ? kind.name : `${kind.description} (${kind.name})` }))
				}
				select.value = 'webdav'
				select.focus()
			} catch (e) {
				error.textContent = e.message
			}
		}

		function showQuestion(view) {
			const question = view.question
			let input
			let suggestions = ''
			if (question.exclusive && question.examples.length) {
				input = el('select', {}, ...question.examples.map((example) =>
					el('option', { value: example.value, text: example.help ? `${example.value || t('(empty)')}: ${example.help.split('\n')[0]}` : example.value })))
			} else if (question.type === 'bool') {
				input = el('select', {}, el('option', { value: 'true', text: t('Yes') }), el('option', { value: 'false', text: t('No') }))
			} else if (question.name === 'config_token') {
				input = el('textarea', { rows: '4', class: 'harvester-recipe', autocomplete: 'off', spellcheck: 'false' })
			} else {
				input = el('input', { type: question.password ? 'password' : 'text', autocomplete: question.password ? 'new-password' : 'off', spellcheck: 'false' })
				if (question.examples.length) {
					// Suggestions rclone knows; any other value may be typed.
					wizardLists += 1
					suggestions = el('datalist', { id: `harvester-wizard-list-${wizardLists}` },
						...question.examples.map((example) => el('option', { value: example.value, label: example.help.split('\n')[0] })))
					input.setAttribute('list', suggestions.id)
				}
			}
			input.value = view.value
			error.textContent = view.error || ''
			const back = el('button', {
				type: 'button',
				text: t('Back'),
				// Before the first question: the choice of the remote's kind, with a new wizard.
				onclick: () => {
					if (!view.first) step('POST', `/rclone/wizard/${session}/back`)
					else {
						api('DELETE', `/rclone/wizard/${session}`).catch(() => {})
						session = null
						chooseType()
					}
				},
			})
			const form = el('form', {
				onsubmit: (event) => {
					event.preventDefault()
					step('POST', `/rclone/wizard/${session}/answer`, { state: view.state, result: input.value })
				},
			},
			field(question.required ? t('{name} (required)', { name: question.name }) : question.name, input),
			suggestions,
			el('p', { class: 'harvester-wizard-help', text: question.help }),
			view.authorize
				? el('div', { class: 'harvester-wizard-authorize' },
					el('p', {},
						el('strong', { text: `${t('Sign in here:')} ` }),
						`${t('the provider’s sign-in opens in Harvester’s own browser, shown below; rclone takes the token when you are done.')} `,
						t('Some providers refuse to sign in in such a browser (Google may say “This browser or app may not be secure”): then use your own computer, as below.')),
					el('button', { type: 'button', text: t('Sign in here'), onclick: () => signInHere(view) }),
					el('p', { text: t('Or on your own computer: with a web browser and rclone (the same version is best), run this, sign in, and paste everything it prints here:') }),
					el('pre', { class: 'harvester-code', text: view.authorize }))
				: '',
			error,
			el('button', { type: 'submit', class: 'primary', text: t('Next') }), back, cancel)
			panel.replaceChildren(el('h3', { text: t('Set up with rclone: {kind}', { kind: view.type }) }), form)
			input.focus()
		}

		// The provider's sign-in in the app's browser (the recorder's screen): the server runs
		// `rclone authorize`, and its token answers the question once the person signed in.
		function signInHere(view) {
			const socket = new WebSocket(`${RECORDER}?rclone=${encodeURIComponent(session)}`)
			signIn = socket
			socket.addEventListener('close', () => { if (signIn === socket) signIn = null })
			const send = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))
			const screen = el('img', { class: 'harvester-screen', alt: t('The sign-in’s browser') })
			const url = el('input', { class: 'harvester-url', readonly: '' })
			const starting = t('Starting rclone and the browser…')
			const message = el('p', { class: 'harvester-muted', text: starting })
			let finished = false
			const back = el('button', { type: 'button', text: t('Back to the question'), onclick: () => { finished = true; socket.close(); showQuestion(view) } })
			socket.addEventListener('message', (event) => {
				// A frame (a binary message): the screen shows it (wireScreen).
				if (typeof event.data !== 'string') {
					if (message.textContent === starting) message.textContent = ''
					return
				}
				const data = JSON.parse(event.data)
				if (data.type === 'frame') {
					if (left(screen, socket)) return
					screen.frame(data.data)
					if (message.textContent === starting) message.textContent = ''
				} else if (data.type === 'cursor') screen.style.cursor = data.cursor
				else if (data.type === 'url') url.value = data.url
				else if (data.type === 'error') { message.textContent = shown(data.message, data.message_l10n); screen.say(message.textContent) }
				else if (data.type === 'viewport') screen.resized(data)
				else if (data.type === 'rclone-done') {
					finished = true
					socket.close()
					render(data.view)
				}
			})
			socket.addEventListener('close', () => {
				if (!finished && panel.contains(screen)) {
					message.textContent ||= t('The browser closed.')
					screen.say(message.textContent)
				}
			})
			const box = wireScreen(screen, send, socket)
			const container = el('div', { class: 'harvester-recorder' })
			container.append(
				el('p', { class: 'harvester-muted', text: t('Sign in and allow rclone’s access; the browser closes by itself once rclone has the token (at most ten minutes).') }),
				overlay(el('div', { class: 'harvester-toolbar' }, url, fullWindow(container, box, send), back), message),
				el('div', { class: 'harvester-stage' }, box))
			panel.replaceChildren(el('h3', { text: t('Set up with rclone: sign in to {kind}', { kind: view.type }) }), container)
			screen.focusKeys()
		}

		function showDone(view) {
			const back = el('button', { type: 'button', text: t('Back'), onclick: () => step('POST', `/rclone/wizard/${session}/back`) })
			if (view.error) {
				panel.replaceChildren(el('h3', { text: t('Set up with rclone') }),
					el('p', { class: 'harvester-error', text: view.error }), error, back, cancel)
				return
			}
			panel.replaceChildren(el('h3', { text: t('Set up with rclone: done') }),
				el('p', { text: t('The configuration rclone wrote (passwords obscured, as rclone keeps them). Use it, then save it with the job’s Save (or Save account).') }),
				el('pre', { class: 'harvester-code harvester-wizard-result', text: view.config }),
				error,
				el('button', {
					type: 'button',
					class: 'primary',
					text: t('Use this configuration'),
					onclick: () => {
						textarea.value = view.config
						close()
						textarea.focus()
					},
				}),
				back, cancel)
		}

		chooseType()
		return panel
	}

	// The help under a pick's pattern (a regular expression): what its named groups give.
	const PATTERN_HELP = () => t('A regular expression. A part written (?P<name>…) becomes {name} for file names and tags, e.g. (?P<year>20\\d\\d) gives {year}.', { name: '{name}', year: '{year}' })

	// One pick in the recorder's panel (a level of links to follow, the file links, the next
	// page): its element (a selector, with the alternatives a job tries when it finds nothing) and
	// its pattern, both editable, what it matches on the page, examples with their values, the
	// proposed file name and tags; and the same controls for each: Pick again (repick) and Remove.
	function renderLevel(title, spec, proposal, send, target, level, suggestions, repick) {
		if (target === 'links' && spec.kind === 'json') return renderJson(title, spec, proposal, send)
		const selector = el('input', { class: 'harvester-pattern', value: spec.selector || '', spellcheck: 'false' })
		selector.addEventListener('change', () => send({ type: 'selector', target, level, selector: selector.value }))
		const box = el('div', { class: 'harvester-level', 'data-target': target, 'data-level': String(level) },
			el('div', { class: 'harvester-level-head' }, el('h4', { text: title }),
				el('button', { type: 'button', text: t('Pick again'), title: t('Pick this on the page again (in its picking mode)'), onclick: () => repick(target, level) }),
				el('button', { type: 'button', text: t('Remove'), title: target === 'follow' ? t('Remove this level (the levels after it move up)') : t('Remove this pick'), onclick: () => send({ type: 'remove', target, level }) })),
			field(target === 'next' && spec.kind === 'number' ? t('The numbers’ container (CSS selector)') : t('Element (selector)'), selector))
		if (spec.alternatives && spec.alternatives.length) {
			box.append(el('p', { class: 'harvester-muted', text: t('Alternatives, tried in this order when it finds nothing: {alternatives}', { alternatives: spec.alternatives.join('  ·  ') }) }))
		}
		if (target === 'next') return renderNext(box, spec, proposal, send)
		// Elements without an address (buttons, rows, cards): the job clicks them in the browser.
		const click = el('input', { type: 'checkbox' })
		click.checked = Boolean(spec.click)
		click.addEventListener('change', () => send({ type: 'click', target, level, click: click.checked }))
		box.append(el('label', { class: 'harvester-click' }, click, ` ${t('Click in the browser')}`))
		if (spec.click) {
			box.append(el('p', { class: 'harvester-muted', text: target === 'links'
				? t('These have no address: the job clicks each in the browser and keeps the file it gives (a download, or a tab that shows the file). The pattern is on their texts.')
				: t('These have no address: the job clicks each in the browser, reads the next level where it lands (a page, a new tab, a dialog) and goes back to this listing. The pattern is on their texts.') }))
		}
		// The pages the file links lead to saved as files (a receipt, an article), not downloaded.
		if (target === 'links') {
			const save = el('select', {},
				...[['', t('Files (download them)')], ['pdf', t('PDF')], ['html', t('HTML (one file)')], ['markdown', t('Markdown (the main text)')]]
					.map(([value, label]) => el('option', { value, text: label })))
			save.value = spec.save || ''
			save.addEventListener('change', () => send({ type: 'save', save: save.value }))
			box.append(field(t('Save the pages as'), save))
			if (spec.save) {
				box.append(el('p', { class: 'harvester-muted', text: t('The job opens the page each of these leads to in the browser and saves the page itself as a file, named after its title ({title}).', { title: '{title}' }) }))
			}
			if (spec.capture && spec.capture.length) {
				box.append(el('p', { class: 'harvester-muted', text: t('The job keeps the files of these types that each page loads: {types}', { types: spec.capture.join(', ') }) }))
			}
		}
		const pattern = el('input', { class: 'harvester-pattern', value: spec.pattern || '', spellcheck: 'false' })
		pattern.addEventListener('change', () => send({ type: 'pattern', target, level, pattern: pattern.value }))
		box.append(field(spec.click ? t('Text must match') : t('Address must match'), pattern, PATTERN_HELP()))
		if (!proposal) return box
		if (proposal.error) box.append(el('p', { class: 'harvester-error', text: proposal.error }))
		box.append(el('p', { text: n('On this page: {matching} of %n link matches (solid outline; dashed: left out).', 'On this page: {matching} of %n links match (solid outline; dashed: left out).', proposal.found, { matching: proposal.matching }) }))
		box.append(examplesList(proposal))
		box.append(renderValues(spec, send, target, level, false),
			el('button', { type: 'button', text: t('Pick a value'), title: t('Click a text near one of these links (a date, a title in its row or card): a value for file names and tags'), onclick: () => repick(target, level, 'value') }),
			el('button', { type: 'button', text: t('Pick tags'), title: t('Click one tag (a chip, a label) in the row or card of one of these links: the tags alike in each card become a list, {tags}, a tag per entry', { tags: '{tags}' }), onclick: () => repick(target, level, 'tags') }))
		if (target === 'follow') box.append(renderPageValues(spec, proposal, send, level, repick))
		if (target === 'links' && proposal.path) {
			const use = (label, apply) => el('button', { type: 'button', text: label, onclick: (e) => { apply(); e.currentTarget.replaceChildren(glyph('✔'), t('will be used')) } })
			box.append(el('p', { text: t('Proposed file name: {path}', { path: proposal.path }) }), use(t('Use it'), () => { suggestions.path = proposal.path }))
			// The same script serves all the files (download.php?id=N): the name the server gives
			// each file is likely the better one.
			if (proposal.generic) {
				box.append(el('p', { class: 'harvester-muted', text: t('The links all have the same name: the name the server gives each file ({disposition}) may be better.', { disposition: '{disposition}' }) }),
					use(t('Use {disposition}', { disposition: '{disposition}' }), () => { suggestions.path = proposal.path.replace(/[^/]*$/, '{disposition}') }))
			}
			if (proposal.tags.length) {
				box.append(el('p', { text: t('Proposed tags: {tags}', { tags: proposal.tags.join(', ') }) }), use(t('Use them'), () => { suggestions.tags = proposal.tags }))
			}
		}
		return box
	}

	// Values as name=value chips; a list (a page's tags) as its entries joined.
	function valueChips(values) {
		return Object.entries(values || {}).map(([k, v]) => el('span', { class: 'harvester-value', text: `${k}=${Array.isArray(v) ? `[${v.join(', ')}]` : v}` }))
	}

	// The examples of a pick: each link's text and its values (the pattern's and the page's).
	function examplesList(proposal) {
		return el('ul', {}, ...(proposal.examples || []).map((example) => el('li', {},
			el('span', { text: example.text || example.url }), ' ', ...valueChips(example.values))))
	}

	// The values of the pages a level's links open (its page_values), with the buttons that pick
	// them there, and what the pages opened so far gave (the built-in values with them).
	function renderPageValues(spec, proposal, send, level, repick) {
		const pages = proposal.pages || []
		const builtIn = { page_title: '{page_title}', site_name: '{site_name}', page_date: '{page_date}', page_lang: '{page_lang}' }
		return el('div', { class: 'harvester-page-values' },
			renderValues(spec, send, 'follow', level, false, true),
			el('button', { type: 'button', text: t('Pick a value on its pages'), title: t('On a page these links open (follow one): click a text, a value for file names and tags'), onclick: () => repick('follow', level, 'page-value') }),
			el('button', { type: 'button', text: t('Pick tags on its pages'), title: t('On a page these links open: click one tag, and those like it become a list, {tags}, a tag per entry', { tags: '{tags}' }), onclick: () => repick('follow', level, 'page-tags') }),
			pages.length
				? el('div', {}, el('h5', { text: t('Values of the pages it opened') }),
					el('ul', {}, ...pages.map((page) => el('li', {}, el('code', { text: page.url }), ' ',
						page.error ? el('span', { class: 'harvester-error', text: page.error }) : '', ...valueChips(page.values)))))
				: el('p', { class: 'harvester-muted', text: t('Each page these links open gives {page_title}, {site_name}, {page_date} and {page_lang}: open one to see them here.', builtIn) }))
	}

	// Where a value of the page is read, in words: in the link, or in its row or card; on the page
	// a level's links open (page).
	function valueWhere(value, page) {
		if (page) return `${t('on its page')} › ${value.selector || ''}: ${value.attribute ? t('attribute {name}', { name: value.attribute }) : t('its text')}`
		const where = value.closest ? t('in its {container}', { container: value.closest }) : t('in the link')
		return `${where}${value.selector ? ` › ${value.selector}` : ''}: ${value.attribute ? t('attribute {name}', { name: value.attribute }) : t('its text')}`
	}

	// A level's values from the page (or a JSON item's fields): name, type, where (the field),
	// the pattern on the text; each changed or removed. The examples above show what they give.
	function renderValues(spec, send, target, level, json, page = false) {
		const values = (page ? spec.page_values : spec.values) || []
		const which = page ? { page: true } : {}
		const rows = values.map((value, index) => {
			const change = (changes) => send({ type: 'value', target, level, index, changes, ...which })
			const input = (key, label) => {
				const box = el('input', { class: 'harvester-pattern', value: value[key] || '', spellcheck: 'false', 'aria-label': label, title: label, placeholder: label })
				box.addEventListener('change', () => change({ [key]: box.value }))
				return box
			}
			const kind = el('select', { 'aria-label': t('Type') }, ...['text', 'number', 'date'].map((type) => {
				const option = el('option', { value: type, text: { text: t('text'), number: t('number'), date: t('date (year, month, day)') }[type] })
				option.selected = (value.type || 'text') === type
				return option
			}))
			kind.addEventListener('change', () => change({ type: kind.value }))
			return el('li', {},
				input('name', t('Name')), ' ', value.many ? el('small', { class: 'harvester-muted', text: t('a list: a tag per entry') }) : kind, ' ',
				json ? input('field', t('Field of the item, e.g. issued')) : el('small', { class: 'harvester-muted', text: valueWhere(value, page) }),
				field(value.many ? t('Pattern the tags must match (empty: all of them)') : t('Pattern on its text (empty: all of it)'), input('regex', t('Pattern'))),
				el('button', { type: 'button', text: t('Remove'), onclick: () => send({ type: 'value-remove', target, level, index, ...which }) }))
		})
		if (page && !rows.length) return el('p', { class: 'harvester-muted', text: t('Values from the pages its links open: none picked.') })
		if (!rows.length) return el('p', { class: 'harvester-muted', text: json ? t('Values: none from the items’ fields.') : t('Values from the page: none (Pick a value).') })
		const heading = json ? t('Values from the items’ fields') : page ? t('Values from the pages its links open') : t('Values from the page')
		return el('div', { class: 'harvester-page-values' }, el('h5', { text: heading }), el('ul', {}, ...rows))
	}

	// File links from a JSON listing (chosen in the Network panel): the request's address, the
	// path to its items, an item's fields for the file's address and text, the page parameter;
	// what the answer gives with them.
	function renderJson(title, spec, proposal, send) {
		const input = (key, label, help) => {
			const box = el('input', { class: 'harvester-pattern', value: spec[key] || '', spellcheck: 'false' })
			box.addEventListener('change', () => send({ type: 'json-edit', changes: { [key]: box.value } }))
			return field(label, box, help)
		}
		const page = spec.page || {}
		const param = el('input', { class: 'harvester-pattern', value: page.param || '', spellcheck: 'false', 'aria-label': t('Page parameter'), placeholder: 'page' })
		const first = el('input', { type: 'number', min: '0', value: String(page.first ?? 1), 'aria-label': t('First value') })
		const step = el('input', { type: 'number', min: '1', value: String(page.step ?? 1), 'aria-label': t('Step') })
		const post = spec.method === 'POST'
		const inBody = (part) => el('label', { title: t('The value goes into the request’s body (a field’s path such as variables.page), not into its address') }, (() => {
			const box = el('input', { type: 'checkbox', class: 'harvester-json-in' })
			box.checked = Boolean(part && part.in === 'body')
			return box
		})(), ` ${t('in the body')}`)
		const pageIn = inBody(page)
		const pages = () => send({ type: 'json-edit', changes: { page: param.value.trim() ? { param: param.value.trim(), first: Number(first.value || 0), step: Number(step.value || 1), in: pageIn.firstChild.checked ? 'body' : 'query' } : null } })
		for (const box of [param, first, step, pageIn.firstChild]) box.addEventListener('change', pages)
		const chain = spec.cursor || {}
		const cursorBox = (key, label, placeholder) => el('input', { class: 'harvester-pattern', value: chain[key] || '', spellcheck: 'false', 'aria-label': label, title: label, placeholder })
		const cursorFrom = cursorBox('from', t('Cursor: its field in the answer'), 'data.items.pageInfo.endCursor')
		const cursorTo = cursorBox('to', t('Sent as (empty: the field is the next page’s address)'), 'variables.after')
		const cursorMore = cursorBox('more', t('More pages while (a field that is true; optional)'), 'pageInfo.hasNextPage')
		const cursorIn = inBody(chain)
		const cursors = () => send({ type: 'json-edit', changes: { cursor: cursorFrom.value.trim() ? { from: cursorFrom.value, to: cursorTo.value, more: cursorMore.value, in: cursorIn.firstChild.checked ? 'body' : 'query' } : null } })
		for (const box of [cursorFrom, cursorTo, cursorMore, cursorIn.firstChild]) box.addEventListener('change', cursors)
		const request = []
		if (post) {
			const text = typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body ?? {}, null, 2)
			const body = el('textarea', { class: 'harvester-json-body', rows: '6', spellcheck: 'false', 'aria-label': t('Body') })
			body.value = text
			body.addEventListener('change', () => send({ type: 'json-edit', changes: { body: body.value } }))
			request.push(el('p', { class: 'harvester-muted', text: t('Asked for with POST ({type}), with this body; a text that is only a value’s placeholder, such as {year}, takes the value.', { type: spec.content_type || 'application/json', year: '"{year}"' }) }), body)
		}
		const headers = Object.entries(spec.headers || {})
		if (headers.length) {
			request.push(el('p', { class: 'harvester-muted', text: t('Headers it sends:') }), el('ul', {}, ...headers.map(([name, value]) => el('li', {},
				el('code', { text: name }), ' ',
				el('span', { text: typeof value === 'string' ? value : t('read when the job runs from the {source} {name}', { source: { cookie: t('cookie'), meta: t('page’s meta'), storage: t('page’s storage') }[value.from] || value.from, name: value.name }) })))))
		}
		if (proposal && proposal.dropped && proposal.dropped.length) {
			request.push(el('p', { class: 'harvester-error', text: t('The page also sent {names}, a token found in none of its cookies, meta or storage: the job leaves it out and sends its cookies. If the listing then answers 401 or 403, it needs a sign-in in the browser (steps) or cookies in the job’s account.', { names: proposal.dropped.join(', ') }) }))
		}
		const fieldName = el('input', { class: 'harvester-pattern', spellcheck: 'false', 'aria-label': t('Field'), placeholder: t('e.g. issued or meta.date') })
		const box = el('div', { class: 'harvester-level', 'data-target': 'links', 'data-level': '0' },
			el('div', { class: 'harvester-level-head' }, el('h4', { text: `${title} (JSON)` }),
				el('button', { type: 'button', text: t('Remove'), title: t('Remove this pick'), onclick: () => send({ type: 'remove', target: 'links', level: 0 }) })),
			el('p', { class: 'harvester-muted', text: t('The files are the items of an answer the page fetched: the job asks for it itself (with its cookies), page by page.') }),
			input('url', t('Request'), t('Its page parameter is set for each page; {year} and the like take the levels’ values.', { year: '{year}' })),
			input('items', t('Items (path in the answer, e.g. data.items)')),
			input('file', t('File’s address (field of an item, e.g. pdf.href)')),
			input('text', t('Text (field of an item, e.g. title)')),
			input('pattern', t('File’s address must match (optional)'), PATTERN_HELP()),
			...request,
			el('div', { class: 'harvester-toolbar' }, el('span', { text: `${t('Pages: parameter')} ` }), param, el('span', { text: ` ${t('from')} ` }), first, el('span', { text: ` ${t('step')} ` }), step, ...(post ? [' ', pageIn] : [])),
			el('div', { class: 'harvester-toolbar' }, el('span', { text: `${t('Or a cursor:')} ` }), cursorFrom, ' → ', cursorTo, ' ', cursorMore, ...(post ? [' ', cursorIn] : [])))
		if (proposal && proposal.error) box.append(el('p', { class: 'harvester-error', text: proposal.error }))
		if (proposal && proposal.chosen) {
			const counts = { items: proposal.items, found: proposal.found, matching: proposal.matching }
			const single = spec.cursor ? t('The answer gives no next cursor: one page.') : t('One page (no page parameter).')
			box.append(el('p', { text: `${t('In the answer: {items} items, {found} with a file’s address; {matching} match the pattern.', counts)} ${proposal.following ? t('The next page:') : single}` }))
			if (proposal.following) box.append(el('code', { text: proposal.following }))
			if (proposal.sample) box.append(el('details', {}, el('summary', { text: t('The first item') }), el('code', { text: proposal.sample })))
			box.append(examplesList(proposal))
		} else {
			box.append(el('p', { class: 'harvester-muted', text: t('Choose its answer in the Network panel again to see what it gives.') }))
		}
		box.append(renderValues(spec, send, 'links', 0, true),
			el('div', { class: 'harvester-toolbar' }, fieldName,
				el('button', { type: 'button', text: t('Add a value'), onclick: () => { if (fieldName.value.trim()) send({ type: 'value-add', target: 'links', level: 0, field: fieldName.value.trim() }) } })))
		return box
	}

	// The next page that is the listing scrolled further (kind scroll): no element to pick, only
	// where (the level of the page it was chosen on) and Remove.
	function renderScrolling(spec, send) {
		const level = Number(spec.level || 0)
		return el('div', { class: 'harvester-level', 'data-target': 'next', 'data-level': String(level) },
			el('div', { class: 'harvester-level-head' }, el('h4', { text: t('Next page') }),
				el('button', { type: 'button', text: t('Remove'), title: t('Remove this pick'), onclick: () => send({ type: 'remove', target: 'next', level }) })),
			el('p', { text: `${t('Scrolled: the job reads what the page shows, then scrolls it for more, a batch at a time, each a page (Pages), and stops at known files.')} ${level === 0 ? t('On the listing.') : t('On the pages of level {level}.', { level })}` }))
	}

	// The next page: one link, or numbered pages (‹ 1 [2] 3 ›: the number one higher than the
	// current page's), with what this page shows and the switch between the two when both fit.
	function renderNext(box, spec, proposal, send) {
		const where = Number(spec.level || 0) === 0 ? t('On the listing.') : t('On the pages of level {level}.', { level: spec.level })
		if (spec.kind === 'number') {
			box.append(el('p', { text: `${t('Numbered pages: the number after the current page’s is followed.')} ${where}` }))
			if (proposal && proposal.kind === 'number') {
				box.append(el('p', {
					text: proposal.following != null
						? t('On this page: numbers {numbers}; this is page {current}, the next is {next}.', { numbers: proposal.numbers.join(' '), current: proposal.current, next: proposal.following })
						: t('On this page: numbers {numbers}; this is page {current}, the next is none (the last page).', { numbers: proposal.numbers.join(' '), current: proposal.current }),
				}))
			}
			if (spec.buttons) box.append(el('p', { class: 'harvester-muted', text: t('The numbers are buttons: the job clicks them in the browser.') }))
			if (proposal && proposal.link) box.append(el('button', { type: 'button', text: t('Use the picked link alone'), onclick: () => send({ type: 'next-kind', kind: 'link' }) }))
		} else {
			box.append(el('p', { text: `${t('The link to the next page.')} ${where}` }))
			if (proposal && proposal.number) box.append(el('button', { type: 'button', text: t('Use numbered pages'), onclick: () => send({ type: 'next-kind', kind: 'number' }) }))
		}
		return box
	}

	// What the recipe's test found: the listing pages it read with the links matched, the first
	// file links with the file names the job would give them, the problems, and the page the
	// browser showed when a step failed.
	// What a page is saved as, in words.
	const SAVED_AS = { pdf: 'PDF', html: 'HTML', markdown: 'Markdown' }

	// The test's outcome in one line, first, coloured by it: failed (a problem, a failed step or
	// file), no file links, stopped, or the file links found.
	function testSummary(result) {
		const problems = result.problems.length + (result.probe && !result.probe.ok ? 1 : 0)
		const [outcome, text] = result.ended === 'stopped' ? ['stopped', t('Stopped.')]
			: problems || result.ended === 'failed' ? ['failed', n('Failed: %n problem, listed below.', 'Failed: %n problems, listed below.', Math.max(problems, 1))]
				: !result.files ? ['empty', t('No file links found.')]
					: ['ok', n('OK: %n file link found.', 'OK: %n file links found.', result.files)]
		return el('p', { class: `harvester-test-summary harvester-test-${outcome}`, text })
	}

	function renderTest(result) {
		const ended = {
			complete: t('It went through the whole site.'),
			files: t('It stopped at the first file links (a test lists a few).'),
			pages: t('It stopped after its pages (a test reads a few).'),
			time: t('It stopped: its time was up.'),
			stopped: t('Stopped.'),
			failed: t('It failed.'),
		}[result.ended] || ''
		const found = n('%n page', '%n pages', result.pages.length)
		const counts = (page) => ({ level: page.level === 0 ? t('Listing') : t('Level {level}', { level: page.level }), page: page.page, matching: page.matching, found: page.found })
		const box = el('div', { class: 'harvester-test' },
			el('h3', { text: t('Test') }),
			testSummary(result),
			el('p', { text: `${n('%n file link on {pages}.', '%n file links on {pages}.', result.files, { pages: found })} ${ended}`.trim() }))
		const choices = result.choices || []
		if (choices.length) box.append(el('p', { text: n('It goes through %n choice: {choices}', 'It goes through %n choices: {choices}', choices.length, { choices: choices.join(', ') }) }))
		if (result.as_job) box.append(el('p', { class: 'harvester-muted', text: t('As the job runs: a new browser with the job’s stored account, in the recipe’s window.') }))
		if (result.probe) {
			const probe = result.probe
			box.append(probe.ok
				? el('p', { text: t('The first file’s first {size} KB: {type}, of the job’s file types.', { size: Math.round(probe.bytes / 1000), type: probe.type || t('no type given') }) })
				: el('p', { class: 'harvester-error' }, el('span', { text: `${t('The first file: {problem}', { problem: probe.problem })} ` }), el('code', { text: probe.address || probe.url })))
		}
		if (result.http) box.append(el('p', { class: 'harvester-muted', text: t('The job reads these pages without the browser (no steps): a page built by JavaScript may show it fewer links than here. Turn on “Use the browser” then.') }))
		if (result.problems.length) box.append(el('ul', { class: 'harvester-error' }, ...result.problems.map((problem) => el('li', { text: problem }))))
		// Optional steps it went on without: no problems of the recipe, but worth knowing.
		const skipped = result.skipped || []
		if (skipped.length) {
			box.append(el('div', { class: 'harvester-skipped' },
				el('p', { class: 'harvester-muted', text: t('Optional steps skipped:') }),
				el('ul', {}, ...skipped.map((step) => el('li', { class: 'harvester-muted', text: t('step {number} ({label}): {why}', { number: step.number, label: step.label, why: step.why }) })))))
		}
		// Elements an alternative selector found: the recipe still works, but the site changed.
		const repaired = result.repaired || []
		if (repaired.length) {
			box.append(el('div', { class: 'harvester-repaired' },
				el('p', { class: 'harvester-muted', text: t('Found by an alternative selector (the recipe is unchanged):') }),
				el('ul', {}, ...repaired.map((line) => el('li', { class: 'harvester-muted', text: line })))))
		}
		box.append(el('ol', { class: 'harvester-test-pages' }, ...result.pages.map((page) => el('li', {},
			el('span', { text: `${page.kind === 'follow' ? t('{level}, page {page}: {matching} of {found} links to follow', counts(page)) : t('{level}, page {page}: {matching} of {found} file links', counts(page))} ` }),
			el('code', { text: page.url }),
			page.choice ? el('small', { class: 'harvester-muted', text: ` ${t('(choice “{choice}”)', { choice: page.choice })}` }) : '',
			page.files.length ? el('ul', {}, ...page.files.map((file) => el('li', {},
				file.problem ? el('span', { class: 'harvester-error', text: `${file.url}: ${file.problem}` }) : el('span', { text: file.path, title: file.url }),
				file.values && Object.keys(file.values).length ? el('span', {}, ' ', ...valueChips(file.values)) : '',
				file.click ? el('small', { class: 'harvester-muted', text: ` ${t('(clicked: “{text}”)', { text: file.text })}` }) : '',
				file.save ? el('small', { class: 'harvester-muted', text: ` ${t('(the page saved as {kind})', { kind: SAVED_AS[file.save] || file.save })}` }) : '',
				file.capture && file.capture.length ? el('small', { class: 'harvester-muted', text: ` ${t('(its files of the types {types})', { types: file.capture.join(', ') })}` }) : ''))) : ''))))
		if (result.pages.some((page) => page.files.some((file) => file.click))) {
			box.append(el('p', { class: 'harvester-muted', text: t('File links that are clicked are listed, not clicked: the test downloads nothing (a run clicks each).') }))
		}
		if (result.pages.some((page) => page.files.some((file) => file.save || (file.capture && file.capture.length)))) {
			box.append(el('p', { class: 'harvester-muted', text: t('Pages to save, or to keep the files of, are listed, not opened: the test saves nothing (a run opens each; a title in the file name comes from the page then).') }))
		}
		if (result.shot) {
			box.append(el('p', { text: `${result.shot.what}: ${result.shot.title || ''} ` }, el('code', { text: result.shot.url })),
				el('img', { class: 'harvester-shot-image', src: `data:image/jpeg;base64,${result.shot.image}`, alt: t('What the browser showed then') }))
		}
		return box
	}

	// Keys the remote browser gets as key presses: they move, delete or confirm rather than type.
	const NON_TEXT_KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp',
		'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)])

	// What a key press on the person's keyboard sends: a key press for the keys above and for
	// shortcuts (Ctrl or Cmd with a letter: Ctrl+A), null for everything that types, which the
	// browser turns into text with the person's own layout (AltGr, dead keys, input methods).
	// AltGr reports Ctrl+Alt on Windows: that is typing, not a shortcut. Ctrl+V pastes.
	function keyAction(event) {
		if (event.isComposing || ['Dead', 'Process', 'Unidentified', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta'].includes(event.key)) return null
		const altGraph = event.getModifierState('AltGraph') || (event.ctrlKey && event.altKey)
		const shortcut = (event.ctrlKey || event.metaKey) && !altGraph && event.key.length === 1 && event.key.toLowerCase() !== 'v'
		if (!NON_TEXT_KEYS.has(event.key) && !shortcut) return null
		const modifiers = [['Control', event.ctrlKey && !altGraph], ['Alt', event.altKey && !altGraph], ['Meta', event.metaKey], ['Shift', event.shiftKey]]
			.filter(([, on]) => on).map(([name]) => name)
		const key = shortcut ? event.key.toLowerCase() : event.key
		return { type: 'key', key: [...modifiers, key].join('+') }
	}
	window.__harvesterKeyAction = keyAction

	// The remote browser's screen: the person's mouse and wheel go to it at the browser's
	// coordinates; the keyboard types into an invisible text field over it (the person's layout),
	// whose text goes to the browser as text. Returns the box to put on the page.
	function wireScreen(screen, send, socket) {
		watchScreen(screen, send, socket)
		// Every key goes to the site, Tab and Escape too: Escape twice within a second leaves the
		// screen for the page's next control, as the hint says while the screen has the keyboard.
		wireScreens += 1
		const hint = el('small', { class: 'harvester-keys-hint', id: `harvester-keys-hint-${wireScreens}`, text: t('Keys go to the site; press Esc twice to leave') })
		const keys = el('textarea', {
			class: 'harvester-keys', 'aria-label': t('Keyboard of the remote browser'), 'aria-describedby': hint.id,
			autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
		})
		// Until its first frame (or instead of it, when the browser cannot start or is taken),
		// the screen says what is going on, not an empty image.
		const notice = el('div', { class: 'harvester-screen-notice', text: t('Starting the browser…') })
		const box = el('div', { class: 'harvester-screen-box' }, screen, notice, keys, hint)
		// A frame: a binary message's JPEG (its object URL, the one before revoked), or base64.
		let frameUrl = null
		screen.frame = (data) => {
			const url = typeof data === 'string' ? `data:image/jpeg;base64,${data}` : URL.createObjectURL(data)
			screen.src = url
			if (frameUrl) URL.revokeObjectURL(frameUrl)
			frameUrl = typeof data === 'string' ? null : url
			notice.hidden = true
		}
		socket.binaryType = 'blob'
		socket.addEventListener('message', (event) => {
			if (typeof event.data !== 'string' && !left(screen, socket)) screen.frame(event.data)
		})
		socket.addEventListener('close', () => {
			if (frameUrl) URL.revokeObjectURL(frameUrl)
			frameUrl = null
		})
		screen.say = (text) => { if (!screen.getAttribute('src')) { notice.textContent = text; notice.hidden = false } }
		screen.focusKeys = () => keys.focus({ preventScroll: true })
		// The remote window's size, as the recorder last confirmed it ({type: viewport}).
		screen.size = { ...VIEWPORT }
		screen.resized = (data) => {
			screen.size = { width: data.width, height: data.height }
			screen.style.aspectRatio = `${data.width} / ${data.height}`
		}

		function point(event) {
			const area = screen.getBoundingClientRect()
			return { x: (event.clientX - area.left) * screen.size.width / area.width, y: (event.clientY - area.top) * screen.size.height / area.height }
		}
		let lastMove = 0
		screen.addEventListener('mousemove', (event) => {
			if (Date.now() - lastMove < 50) return
			lastMove = Date.now()
			send({ type: 'mouse', event: 'move', ...point(event) })
		})
		for (const kind of ['down', 'up']) {
			screen.addEventListener(`mouse${kind}`, (event) => {
				event.preventDefault()
				screen.focusKeys()
				// event.detail: the click's count (2 for a double click's second), for the page's dblclick.
				send({ type: 'mouse', event: kind, button: event.button === 2 ? 'right' : 'left', count: Math.min(3, Math.max(1, event.detail || 1)), ...point(event) })
			})
		}
		screen.addEventListener('contextmenu', (event) => event.preventDefault())
		// The wheel's movement added up and sent once a frame, in pixels (a trackpad fires dozens
		// of events a second; one message each queued up behind the browser: a late, jerky scroll).
		let wheel = null
		screen.addEventListener('wheel', (event) => {
			event.preventDefault()
			const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? screen.size.height : 1
			const scale = screen.size.height / (screen.getBoundingClientRect().height || screen.size.height)
			if (!wheel) {
				wheel = { dx: 0, dy: 0 }
				requestAnimationFrame(() => {
					send({ type: 'wheel', dx: Math.round(wheel.dx), dy: Math.round(wheel.dy) })
					wheel = null
				})
			}
			wheel.dx += event.deltaX * unit * scale
			wheel.dy += event.deltaY * unit * scale
		}, { passive: false })

		let escaped = 0
		keys.addEventListener('keydown', (event) => {
			if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
				if (Date.now() - escaped < 1000) {
					event.preventDefault()
					escaped = 0
					leaveScreen(box)
					return
				}
				escaped = Date.now()
			}
			const action = keyAction(event)
			if (!action) return // typing: the text arrives as input
			event.preventDefault()
			send(action)
		})
		// The typed text, once composed (dead keys and input methods finish in compositionend).
		const flush = () => {
			const text = keys.value
			keys.value = ''
			if (text) send({ type: 'text', text })
		}
		keys.addEventListener('input', (event) => { if (!event.isComposing) flush() })
		keys.addEventListener('compositionend', flush)
		keys.addEventListener('paste', (event) => {
			event.preventDefault()
			send({ type: 'text', text: event.clipboardData.getData('text') })
		})
		return box
	}

	// The keyboard out of a browser's screen (Escape twice): to the next control after it on the
	// page, or the first one before it when none follows.
	let wireScreens = 0
	function leaveScreen(box) {
		const controls = [...document.querySelectorAll('button, input, select, textarea, a[href], summary')]
			.filter((node) => !box.contains(node) && !node.disabled && node.getClientRects().length)
		const next = controls.find((node) => box.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
		const target = next || controls.reverse().find((node) => box.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)
		if (target) target.focus()
		else document.activeElement.blur()
	}

	// The recorder's view over the whole window, with its controls floating over the screen:
	// the remote browser takes the view's size (pages lay out for it, not scaled), and back
	// to the usual size on leaving. Returns the switch's button.
	function fullWindow(container, box, send) {
		let timer = null
		const fit = () => {
			if (!container.classList.contains('harvester-wide')) return
			send({ type: 'viewport', width: Math.round(box.clientWidth), height: Math.round(box.clientHeight) })
		}
		const resized = () => { clearTimeout(timer); timer = setTimeout(fit, 300) }
		// Drawn, not a character: fonts often lack ⛶.
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
		svg.setAttribute('viewBox', '0 0 24 24')
		svg.setAttribute('width', '18')
		svg.setAttribute('height', '18')
		svg.setAttribute('aria-hidden', 'true')
		const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
		path.setAttribute('d', 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5')
		path.setAttribute('fill', 'none')
		path.setAttribute('stroke', 'currentColor')
		path.setAttribute('stroke-width', '2')
		svg.append(path)
		const button = el('button', { class: 'harvester-wide-switch', title: t('Full window (again: back)'), 'aria-label': t('Full window') }, svg)
		const leave = () => {
			container.classList.remove('harvester-wide')
			button.setAttribute('aria-pressed', 'false')
			window.removeEventListener('resize', resized)
			send({ type: 'viewport', ...VIEWPORT })
		}
		// The browser's full screen puts the view above everything (Nextcloud's header too,
		// which no z-index inside the page can cover); Esc leaves it as usual.
		document.addEventListener('fullscreenchange', () => {
			if (!document.fullscreenElement && container.classList.contains('harvester-wide')) leave()
			else resized()
		})
		button.addEventListener('click', () => {
			if (container.classList.contains('harvester-wide')) {
				if (document.fullscreenElement) document.exitFullscreen().catch(() => leave())
				else leave()
				return
			}
			container.classList.add('harvester-wide')
			button.setAttribute('aria-pressed', 'true')
			window.addEventListener('resize', resized)
			const request = container.requestFullscreen ? container.requestFullscreen() : Promise.reject(new Error('none'))
			// Without the browser's full screen (refused, or none), the page's own full window.
			request.catch(() => null).finally(() => requestAnimationFrame(fit))
		})
		return button
	}

	// The controls over the screen in a full window: the bar collapses to one button.
	function overlay(...children) {
		const bar = el('div', { class: 'harvester-overlay' }, ...children)
		const collapse = el('button', {
			class: 'harvester-overlay-toggle',
			text: '▾',
			title: t('Hide or show the controls'),
			'aria-label': t('Hide or show the controls'),
			onclick: () => bar.classList.toggle('harvester-overlay-hidden'),
		})
		bar.prepend(collapse)
		return bar
	}

	// The screen's frames only while someone sees them: the browser stops sending them while the
	// page is hidden (another tab, a minimized window) and starts again when it shows. Once the
	// screen left the page (another view of the app, opened without the view's Cancel), its
	// connection closes at once, which ends the browser on the server and frees it, instead of
	// at the browser's idle time limit.
	function watchScreen(screen, send, socket) {
		let shown = false
		const visibility = () => send({ type: 'screen', visible: document.visibilityState === 'visible' })
		const watch = new MutationObserver(() => {
			if (screen.isConnected) shown = true
			else if (shown) socket.close()
		})
		const stop = () => {
			watch.disconnect()
			document.removeEventListener('visibilitychange', visibility)
		}
		watch.observe(document.body, { childList: true, subtree: true })
		document.addEventListener('visibilitychange', visibility)
		socket.addEventListener('open', () => { if (document.visibilityState !== 'visible') visibility() })
		socket.addEventListener('close', stop)
	}

	// A browser's view that is no longer on the page (another view of the app was opened without
	// its Cancel): its connection closes, which ends the browser on the server and frees it.
	function left(screen, socket) {
		if (screen.isConnected) return false
		socket.close()
		return true
	}

	// Which address the sites see this browser come from (the server's, or the proxy's), as the
	// server asked Cloudflare through the browser's own connection: the proof that a proxy is used.
	// The browser's cookies (the browser views' Cookies panel; the recorder's jar.py): grouped by
	// domain, the page's site's or all, values hidden until "Show" (a value is often the sign-in
	// itself); each to change or delete, a domain's all at once, one to add. intoAccount(text,
	// count) takes a cookies.txt of the shown cookies into the job's account (null: not offered);
	// keep offers "Use for this job" (the browser's session kept for the job, the browser open).
	// Returns { button, box, handle(data) } (handle: whether the message was the panel's).
	function cookiesPanel(send, intoAccount, keep) {
		let everything = false
		let host = ''
		let groups = []
		const values = {}
		const key = (cookie) => JSON.stringify([cookie.name, cookie.domain, cookie.path])
		const status = el('p', { class: 'harvester-muted', role: 'status' })
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const list = el('div', { class: 'harvester-cookie-groups' })
		const form = el('div', { class: 'harvester-cookie-form' })
		const scope = el('select', { 'aria-label': t('Which cookies') },
			el('option', { value: 'site', text: t('This site’s') }), el('option', { value: 'all', text: t('All') }))
		const load = () => send({ type: 'cookies', all: everything })
		scope.addEventListener('change', () => { everything = scope.value === 'all'; load() })
		const readable = (expires) => expires ? new Date(expires * 1000).toLocaleString() : t('session')

		// Add (cookie null) or change a cookie. A value left empty while changing keeps the one the
		// panel never showed.
		function edit(cookie) {
			const input = (value, attributes = {}) => { const node = el('input', attributes); node.value = value; return node }
			const name = input(cookie ? cookie.name : '', { 'aria-label': t('Name') })
			const value = input(cookie && key(cookie) in values ? values[key(cookie)] : '', {
				'aria-label': t('Value'), placeholder: cookie && !(key(cookie) in values) ? t('(unchanged)') : '', autocomplete: 'off', spellcheck: 'false',
			})
			const domain = input(cookie ? cookie.domain : host, { 'aria-label': t('Domain') })
			const path = input(cookie ? cookie.path : '/', { 'aria-label': t('Path') })
			const expiresAt = cookie && cookie.expires ? new Date(cookie.expires * 1000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
			const expires = input(expiresAt, { type: 'datetime-local', 'aria-label': t('Expires (empty: the session)') })
			const secure = el('input', { type: 'checkbox' })
			secure.checked = cookie ? cookie.secure : true
			const httpOnly = el('input', { type: 'checkbox' })
			httpOnly.checked = Boolean(cookie && cookie.httpOnly)
			const sameSite = el('select', { 'aria-label': 'SameSite' }, ...['Lax', 'Strict', 'None'].map((v) => el('option', { value: v, text: v })))
			sameSite.value = cookie ? cookie.sameSite || 'Lax' : 'Lax'
			const save = () => {
				const wanted = {
					name: name.value.trim(),
					value: cookie && !value.value && !(key(cookie) in values) ? null : value.value,
					domain: domain.value.trim(),
					path: path.value.trim() || '/',
					expires: expires.value ? Math.floor(new Date(expires.value).getTime() / 1000) : null,
					secure: secure.checked,
					httpOnly: httpOnly.checked,
					sameSite: sameSite.value,
				}
				const message = { type: 'cookie-set', cookie: wanted, all: everything }
				if (cookie) message.original = { name: cookie.name, domain: cookie.domain, path: cookie.path }
				send(message)
				form.replaceChildren()
			}
			form.replaceChildren(el('h4', { text: cookie ? t('Change {name}', { name: cookie.name }) : t('Add a cookie') }),
				field(t('Name'), name), field(t('Value'), value), field(t('Domain'), domain, t('This site, a parent (example.com) or a subdomain; a leading dot: its subdomains too.')),
				field(t('Path'), path), field(t('Expires'), expires, t('Empty: until the browser closes (a session cookie).')),
				el('label', {}, secure, ' Secure '), el('label', {}, httpOnly, ' HttpOnly '), field('SameSite', sameSite),
				el('div', { class: 'harvester-toolbar' },
					el('button', { type: 'button', class: 'primary', text: cookie ? t('Save cookie') : t('Add cookie'), onclick: save }),
					el('button', { type: 'button', text: t('Cancel'), onclick: () => form.replaceChildren() })))
		}

		function render() {
			list.replaceChildren(...(groups.length ? groups : [null]).map((group) => {
				if (!group) return el('p', { class: 'harvester-muted', text: everything ? t('No cookies.') : host ? t('No cookies for {host}.', { host }) : t('No cookies for this page.') })
				return el('div', { class: 'harvester-cookie-group', 'data-domain': group.domain },
					el('div', { class: 'harvester-level-head' }, el('h4', { text: group.domain }),
						el('button', { type: 'button', class: 'error', text: t('Delete all'), title: t('Delete every cookie of {domain}', { domain: group.domain }), onclick: () => send({ type: 'cookies-delete-site', domain: group.domain, all: everything }) })),
					el('table', { class: 'harvester-cookies' },
						el('tr', {}, ...[t('Name'), t('Value'), t('Path'), t('Expires'), t('Flags'), ''].map((text) => el('th', { text }))),
						...group.cookies.map((cookie) => {
							const known = key(cookie) in values
							const flags = [cookie.secure ? 'Secure' : '', cookie.httpOnly ? 'HttpOnly' : '', `SameSite=${cookie.sameSite}`].filter(Boolean).join(' ')
							return el('tr', { 'data-cookie': cookie.name },
								el('td', {}, el('code', { text: cookie.name })),
								el('td', {}, known ? el('code', { class: 'harvester-cookie-value', text: values[key(cookie)] }) : el('span', { class: 'harvester-muted', text: `•••• (${cookie.size})` }),
									el('button', { type: 'button', class: 'harvester-tertiary', text: known ? t('Hide') : t('Show'), onclick: () => {
										if (known) { delete values[key(cookie)]; render() } else send({ type: 'cookie-show', name: cookie.name, domain: cookie.domain, path: cookie.path })
									} })),
								el('td', { text: cookie.path }),
								el('td', { text: readable(cookie.expires) }),
								el('td', { text: flags }),
								el('td', {},
									el('button', { type: 'button', text: t('Edit'), onclick: () => edit(cookie) }),
									el('button', { type: 'button', class: 'error', text: t('Delete'), onclick: () => send({ type: 'cookie-delete', name: cookie.name, domain: cookie.domain, path: cookie.path, all: everything }) })))
						})))
			}))
		}

		const actions = el('div', { class: 'harvester-toolbar' }, scope,
			el('button', { type: 'button', text: t('Refresh'), onclick: load }),
			el('button', { type: 'button', text: t('Add'), onclick: () => edit(null) }))
		if (intoAccount) {
			actions.append(el('button', {
				type: 'button',
				text: t('Into the account'),
				title: t('These cookies (this site’s, or all) as a cookies.txt into the job’s account: stored once you save it'),
				onclick: () => send({ type: 'cookies-export', all: everything }),
			}))
		}
		if (keep) {
			actions.append(el('button', {
				type: 'button',
				text: t('Use for this job'),
				title: t('Keep the browser’s session (cookies, local storage) for the job’s next run; the browser stays open'),
				onclick: () => send({ type: 'cookies-keep' }),
			}))
		}
		const box = el('div', { class: 'harvester-cookies-panel', hidden: '' },
			el('h3', { text: t('Cookies') }),
			el('p', { class: 'harvester-muted', text: t('The browser’s cookies, changed at once. Values stay hidden until you show one: they are often the sign-in itself.') }),
			actions, error, status, list, form)
		const button = el('button', {
			type: 'button',
			text: t('Cookies'),
			title: t('See, change or take over the browser’s cookies'),
			'aria-expanded': 'false',
			onclick: () => {
				box.hidden = !box.hidden
				button.setAttribute('aria-expanded', String(!box.hidden))
				if (!box.hidden) load()
			},
		})

		function handle(data) {
			if (data.type === 'cookies') {
				host = data.host
				groups = data.groups
				error.textContent = ''
				render()
			} else if (data.type === 'cookie-value') {
				values[key(data)] = data.value
				render()
			} else if (data.type === 'cookies-error') error.textContent = data.message
			else if (data.type === 'cookies-export') {
				if (intoAccount) {
					Promise.resolve(intoAccount(data.text, data.count))
						.then((text) => { status.textContent = text || '' })
						.catch((e) => { error.textContent = e.message })
				}
			} else if (data.type === 'cookies-kept') status.textContent = t('Kept for the job: its next run starts with this session.')
			else return false
			return true
		}
		return { button, box, handle }
	}

	function networkLine() {
		const line = el('p', { class: 'harvester-muted harvester-network', text: t('Checking which address sites see…') })
		line.show = (data) => {
			const where = data.proxied ? t('through {proxy}', { proxy: proxyName(data.via) }) : t('directly, from the server')
			const address = data.country ? `${data.ip} (${data.country})` : data.ip
			line.textContent = data.error
				? t('Sites see: unknown ({where}; the check failed: {error})', { where, error: data.error })
				: t('Sites see {address}, {where}.', { address, where })
			line.classList.toggle('harvester-proxied', Boolean(data.proxied && !data.error))
		}
		return line
	}

	// What a job's browser showed when a step failed or a page asked for a person: the picture,
	// the page's address and title; from here the browser opens live at that page.
	async function showShot(root, job) {
		const view = el('div', { class: 'harvester-shot' }, el('p', { class: 'harvester-muted', text: t('Loading…') }))
		root.replaceChildren(view)
		let shot
		try {
			shot = await api('GET', `/jobs/${job.id}/shot`)
		} catch (e) {
			view.replaceChildren(el('p', { class: 'harvester-error', role: 'alert', text: e.message }),
				el('button', { text: t('Back'), onclick: () => show(root) }))
			return
		}
		if (!root.contains(view)) return
		view.replaceChildren(
			el('div', { class: 'harvester-header' },
				el('div', {},
					el('h2', { text: t('{name}: what the browser saw', { name: job.name }) }),
					el('p', { class: 'harvester-muted', text: `${shot.what} · ${when(shot.at)}` })),
				el('div', { class: 'harvester-actions' },
					el('button', { class: 'primary', text: t('Open in the browser'), title: t('The job’s browser at this page, with its session, to look live'), onclick: () => openSession(root, job, 'shot') }),
					el('button', { text: t('Back'), onclick: () => show(root) }))),
			el('p', {}, el('strong', { text: shot.title || t('(no title)') }), el('br'), el('code', { text: shot.url })),
			el('img', { class: 'harvester-shot-image', src: `data:image/jpeg;base64,${shot.image}`, alt: t('The page {address} as the job’s browser showed it', { address: shot.url }) }))
	}

	// The remote browser's navigation: Back, Forward and Reload, buttons as any other (Tab and
	// Enter or Space reach them); the server records none of them outside the mode record.
	function navigation(send) {
		return [['back', t('Back'), t('The page before')], ['forward', t('Forward'), t('The page after')], ['reload', t('Reload'), t('Load this page again')]]
			.map(([type, text, title]) => el('button', { type: 'button', text, title, onclick: () => send({ type }) }))
	}

	// A job's browser with the job's session: at the page that asked for a person (the person
	// answers it), or with at 'shot' at the page of its last failed step (to look live). "Done"
	// keeps the session and runs the job again.
	function openSession(root, job, at = '') {
		const socket = new WebSocket(`${RECORDER}?job=${job.id}${at ? `&at=${encodeURIComponent(at)}` : ''}`)
		const send = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))
		const screen = el('img', { class: 'harvester-screen', alt: t('The job’s browser') })
		const url = el('input', { class: 'harvester-url', value: job.challenge_url || '', 'aria-label': t('Address') })
		url.addEventListener('keydown', (event) => { if (event.key === 'Enter') send({ type: 'goto', url: url.value }) })
		const starting = t('Starting the browser…')
		const message = el('p', { class: 'harvester-muted', text: starting })
		const network = networkLine()
		const done = el('button', {
			class: 'primary',
			text: t('Done'),
			title: t('Keep this session for the job and run it again'),
			onclick: () => { done.disabled = true; send({ type: 'save-session' }) },
		})
		// The job's account takes cookies when its source has the field; stored only once the
		// person confirms (there is no form here to save it with).
		const source = sources.find((s) => s.name === job.source)
		const intoAccount = source && source.credentials.includes('cookies')
			? async (text, count) => {
				if (!await ask(n('Store this cookie as the account’s Cookies of “{name}”? It replaces the ones stored, and the job’s kept session is forgotten.', 'Store these %n cookies as the account’s Cookies of “{name}”? They replace the ones stored, and the job’s kept session is forgotten.', count, { name: job.name }), t('Store'))) return t('Not stored.')
				await api('PUT', `/jobs/${job.id}/credentials`, { cookies: text })
				return n('%n cookie stored in the job’s account.', '%n cookies stored in the job’s account.', count)
			}
			: null
		const cookies = cookiesPanel(send, intoAccount, true)
		socket.addEventListener('message', (event) => {
			// A frame (a binary message): the screen shows it (wireScreen).
			if (typeof event.data !== 'string') {
				if (message.textContent === starting) message.textContent = ''
				return
			}
			const data = JSON.parse(event.data)
			if (cookies.handle(data)) return
			if (data.type === 'frame') {
				if (left(screen, socket)) return
				screen.frame(data.data)
				if (message.textContent === starting) message.textContent = ''
			} else if (data.type === 'cursor') screen.style.cursor = data.cursor
			else if (data.type === 'url') url.value = data.url
			else if (data.type === 'error') { message.textContent = shown(data.message, data.message_l10n); done.disabled = false; screen.say(message.textContent) }
			else if (data.type === 'session-saved') { socket.close(); show(root) }
			else if (data.type === 'viewport') screen.resized(data)
			else if (data.type === 'network') network.show(data)
		})
		socket.addEventListener('close', () => { if (root.contains(screen)) { message.textContent ||= t('The browser closed.'); screen.say(message.textContent) } })
		const box = wireScreen(screen, send, socket)
		const container = el('div', { class: 'harvester-recorder' })
		container.append(
			el('div', { class: 'harvester-header' },
				el('div', {},
					el('h2', { text: at === 'shot' ? t('{name}: in the job’s browser', { name: job.name }) : t('{name}: continue in the browser', { name: job.name }) }),
					el('p', {
						class: 'harvester-muted',
						text: at === 'shot'
							? t('The job’s browser with its session, at the page where it stopped. Look around (nothing is recorded); Done keeps this session and runs the job again, Cancel leaves it as it was.')
							: t('The site asks for a person. Answer it here as you would in your own browser (and sign in, if it asks); then press Done. The job keeps this session and runs again.'),
					}))),
			overlay(
				el('div', { class: 'harvester-toolbar' }, ...navigation(send), url,
					el('button', { type: 'button', text: t('Go'), onclick: () => send({ type: 'goto', url: url.value }) }),
					fullWindow(container, box, send), cookies.button, done,
					el('button', { text: t('Cancel'), onclick: () => { socket.close(); show(root) } })),
				network, message, cookies.box),
			el('div', { class: 'harvester-stage' }, box))
		root.replaceChildren(container)
		screen.focusKeys()
	}

	// Browse (a job form's address of a gallery, a video site, a feed or a repository): the
	// recorder's browser alone, nothing recorded, at the field's address if it has one; "Use this
	// address" takes the browser's page into the field and goes back to the form, as Cancel does
	// without it. The form's browser options (HTTP/1.1, the proxy, the disguise, cookie banners)
	// hold as in the recorder.
	function openBrowse(root, page, input) {
		const typed = input.value.trim()
		const flags = ['http1', 'home', 'stealth', 'consent'].map((name) => page.querySelector(`[data-option="${name}"]`))
			.filter((box) => box && box.checked).map((box) => `&${box.dataset.option}=1`).join('')
		const at = /^https?:\/\/\S+$/.test(typed) ? `&url=${encodeURIComponent(typed)}` : ''
		const socket = new WebSocket(`${RECORDER}?browse=1${at}${flags}`)
		const send = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))
		const screen = el('img', { class: 'harvester-screen', alt: t('Harvester’s browser') })
		const url = el('input', { class: 'harvester-url', value: at ? typed : '', placeholder: t('https://… the address to look at'), 'aria-label': t('Address') })
		url.addEventListener('keydown', (event) => { if (event.key === 'Enter') send({ type: 'goto', url: url.value }) })
		const starting = t('Starting the browser…')
		const message = el('p', { class: 'harvester-error', role: 'alert' })
		const close = () => { socket.close(); root.replaceChildren(page) }
		const use = el('button', {
			class: 'primary',
			text: t('Use this address'),
			title: t('The browser’s page into the form’s field'),
			onclick: () => {
				if (!/^https?:\/\//.test(url.value)) return
				input.value = url.value
				// The field's checks follow, as when typed.
				input.dispatchEvent(new Event('input', { bubbles: true }))
				close()
				input.focus()
			},
		})
		socket.addEventListener('message', (event) => {
			if (typeof event.data !== 'string') return // a frame: the screen shows it (wireScreen)
			const data = JSON.parse(event.data)
			if (data.type === 'frame') { if (!left(screen, socket)) screen.frame(data.data) }
			else if (data.type === 'cursor') screen.style.cursor = data.cursor
			else if (data.type === 'url') url.value = data.url
			else if (data.type === 'error') { message.textContent = shown(data.message, data.message_l10n); screen.say(message.textContent) }
			else if (data.type === 'viewport') screen.resized(data)
		})
		socket.addEventListener('close', () => { if (root.contains(screen)) { message.textContent ||= t('The browser closed.'); screen.say(message.textContent) } })
		const box = wireScreen(screen, send, socket)
		screen.say(starting)
		const container = el('div', { class: 'harvester-recorder harvester-browse' })
		container.append(
			el('div', { class: 'harvester-header' },
				el('div', {},
					el('h2', { text: t('Browse') }),
					el('p', { class: 'harvester-muted', text: t('Go to the page the job should fetch from (a gallery, a channel, a feed, a repository), then press Use this address. Nothing is recorded.') }))),
			overlay(
				el('div', { class: 'harvester-toolbar' }, ...navigation(send), url,
					el('button', { type: 'button', text: t('Go'), onclick: () => send({ type: 'goto', url: url.value }) }),
					fullWindow(container, box, send),
					el('span', { class: 'harvester-toolbar-end' }, use, el('button', { text: t('Cancel'), onclick: close }))),
				message),
			el('div', { class: 'harvester-stage' }, box))
		root.replaceChildren(container)
		url.focus()
	}

	// The recorder: the browser's screen, the person's mouse and keys to it, and the recipe so far;
	// settings() gives the form's settings the recipe's test uses (the file names, the pages, the
	// file types), jobId() the saved job's id (the test as the job runs uses its account).
	function openRecorder(root, page, textarea, apply, settings = () => ({}), jobId = () => null) {
		let recipe = {}
		try {
			recipe = JSON.parse(textarea.value || '{}')
		} catch (e) {}
		// The recipe as it came, to ask before Cancel drops changes (keys in order: the recorder's
		// copy may list them otherwise).
		const canonical = (value) => JSON.stringify(value, (key, part) => (part && typeof part === 'object' && !Array.isArray(part)
			? Object.fromEntries(Object.entries(part).filter(([, v]) => !(v === undefined || v === null || v === '' || (typeof v === 'object' && !Object.keys(v).length))).sort(([a], [b]) => (a < b ? -1 : 1)))
			: part))
		const opened = canonical(recipe)
		let proposals = {}
		// The recorder's warnings of addresses with a token of this visit (spent when the job runs).
		let warnings = []
		let testing = false
		let tested = null
		// What the test did with each step (by index): its last event from the app ({state, attempt,
		// of, seconds, why}, site.step_event), a pause's end (ends); the step whose editor is open.
		let played = {}
		let editing = null
		let focusEditor = false
		// The steps as the test played them: an edit that moves, adds or removes steps forgets the
		// marks (they would fall on other steps).
		let playedShape = ''
		const shape = () => JSON.stringify((recipe.steps || []).map((step) => [step.action, step.selector || step.url || '']))
		// The page's answers in JSON (the Network panel), and those shown (Preview): id → the
		// server's {text, truncated, kept}, or null while it is on its way.
		let requests = []
		const previews = new Map()
		const suggestions = {}
		// A recipe with steps opens in Browse: recording asks first where its new steps go (after
		// which step, and whether the later ones stay), never replacing them unasked.
		let placed = !(recipe.steps || []).length
		// A password the recipe holds (the recorder's warning on load).
		const leaks = el('div', { class: 'harvester-warning', 'aria-live': 'polite' })
		// The form's "HTTP/1.1 only", "Through the proxy", "Disguise the browser" and "Dismiss cookie
		// banners", known before the browser starts (a saved job's own options win for its recordings).
		const flags = ['http1', 'home', 'stealth', 'consent'].map((name) => page.querySelector(`[data-option="${name}"]`))
		const query = flags.filter((box) => box && box.checked).map((box) => `${box.dataset.option}=1`).join('&')
		const socket = new WebSocket(query ? `${RECORDER}?${query}` : RECORDER)
		const send = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))
		const screen = el('img', { class: 'harvester-screen', alt: t('The recorder’s browser') })
		const url = el('input', { class: 'harvester-url', placeholder: t('https://… the site’s first page'), 'aria-label': t('Address') })
		const message = el('p', { class: 'harvester-error', role: 'alert' })
		const network = networkLine()
		const panel = el('div', { class: 'harvester-steps' })
		const modes = el('fieldset', { class: 'harvester-modes' }, el('legend', { class: 'harvester-hidden', text: t('Mode') }))
		// No job yet (or not saved): the cookies go into the form's account field, stored with Save.
		const cookieField = page.querySelector('[data-credential="cookies"]')
		const cookies = cookiesPanel(send, cookieField
			? (text, count) => {
				cookieField.value = text
				cookieField.dispatchEvent(new Event('input', { bubbles: true }))
				return n('%n cookie in the account’s Cookies field: stored with the job when you save it.', '%n cookies in the account’s Cookies field: stored with the job when you save it.', count)
			}
			: null, false)
		const help = {
			record: t('Use the site as usual: sign in and go to the listing. Clicks, typing, addresses typed and Back or Forward are recorded; scrolling is not (add “scroll to load more” for a listing that grows as it is scrolled).'),
			browse: t('Go anywhere without recording (into a year, an issue, …) to pick there.'),
			follow: t('Click one link that leads to a further listing (a year, a category): similar links are picked with it.'),
			links: t('Click one file link: the similar ones are picked with it, and a pattern is proposed.'),
			next: t('Click the link to the next page of this listing (if there is one); for numbered pages (1 2 3 …), click the number of the next page.'),
		}
		const modeHelp = el('small', { text: (recipe.steps || []).length ? help.browse : help.record })
		// Where the person acts: the page, or a frame in it (recorder.js reports it as the mouse
		// or the focus comes in).
		const where = el('small', { class: 'harvester-where', 'aria-live': 'polite', text: t('Acting in: the page') })
		const showWhere = (frame) => {
			where.textContent = frame ? t('Acting in a frame: {host} (level {level})', { host: frame.host || t('(no address)'), level: frame.level }) : t('Acting in: the page')
		}
		const scroll = el('button', {
			type: 'button',
			text: t('Add step: scroll to load more'),
			title: t('A step: scroll to the end of the page until no more comes (a listing that loads more as it is scrolled)'),
			onclick: () => send({ type: 'scroll' }),
		})
		// The steps of yours, where the recording is: an approval in your app (once you approved
		// and the site went on: it waits for this address), and a handover (before what only you
		// can do in the page).
		const approve = el('button', {
			type: 'button',
			text: t('Add step: wait for your approval'),
			title: t('After you approved the sign-in in your app and the site went on: a step that waits for your approval when the job runs, until the page shows this address'),
			onclick: () => send({ type: 'person', action: 'approve', label: t('Approve the sign-in in your app') }),
		})
		const handover = el('button', {
			type: 'button',
			text: t('Add step: hand over to you'),
			title: t('Before what only you can do (a passkey, a check): a step that stops the job here, for you to go on in its browser'),
			onclick: () => send({ type: 'person', action: 'handover', label: t('Sign in yourself (a passkey)') }),
		})
		// Steps are added only while recording: elsewhere the buttons are off, and say so.
		const addHint = el('small', { class: 'harvester-muted', text: t('Choose Record steps to add steps') })
		const addable = (on) => {
			for (const button of [scroll, approve, handover]) button.disabled = !on
			addHint.hidden = on
		}
		const radios = {}
		let beforeUntil = null
		const labels = [['record', t('Record steps')], ['browse', t('Browse')], ['follow', t('Pick links to follow')], ['links', t('Pick file links')], ['next', t('Pick next-page link')]]
		const placing = el('div', { class: 'harvester-placing' })
		let current = placed ? 'record' : 'browse'
		addable(current === 'record')
		const choose = (mode, text, level, target) => {
			// Picking a value has no radio of its own: it is a level's, started from its box. Recording
			// on a recipe with steps waits for where the new ones go: the mode stays as it was.
			const shown = mode === 'record' && !placed ? current : mode
			for (const [name, radio] of Object.entries(radios)) radio.checked = name === shown
			if (shown !== mode) {
				askPlace()
				return
			}
			placing.replaceChildren()
			current = mode
			beforeUntil = null
			send(level === undefined ? { type: 'mode', mode } : { type: 'mode', mode, level, target })
			modeHelp.textContent = text || help[mode]
			addable(mode === 'record')
			screen.focusKeys()
		}
		// The element an approval or a handover waits for, picked on the page: then back to the
		// mode before (beforeUntil).
		// With purpose wait: the element a new step "wait" after the step waits for.
		const pickUntil = (index, purpose = '') => {
			beforeUntil = beforeUntil || current
			for (const radio of Object.values(radios)) radio.checked = false
			current = 'until'
			send({ type: 'mode', mode: 'until', step: index, ...(purpose ? { purpose } : {}) })
			modeHelp.textContent = purpose === 'wait'
				? t('Click the element the job waits for after step {number} (a result, a list): it goes on once it shows.', { number: index + 1 })
				: t('Click the element the page shows once you are through (your accounts, your name): the job waits for it.')
			addable(false)
			screen.focusKeys()
		}
		// Where the new steps of a recipe with steps go: after a step (the last, unless chosen),
		// keeping the later ones; from there on, instead of the later ones; or instead of all.
		function askPlace() {
			const count = (recipe.steps || []).length
			const after = el('select', { 'aria-label': t('After which step') },
				...Array.from({ length: count + 1 }, (_, number) => el('option', { value: String(number), text: number ? t('after step {number}', { number }) : t('before step 1') })))
			after.value = String(count)
			const start = (replace, at) => {
				send({ type: 'record-at', after: at === undefined ? Number(after.value) : at, replace })
				placed = true
				choose('record')
			}
			placing.replaceChildren(
				el('span', { text: `${t('This recipe has steps. Record new ones')} ` }), after, ' ',
				el('button', { type: 'button', class: 'primary', text: t('Append'), title: t('The new steps go in there; the steps after it stay after them'), onclick: () => start(false) }),
				el('button', { type: 'button', text: t('Replace from there'), title: t('The steps after that place go; the new ones take their place'), onclick: () => start(true) }),
				el('button', { type: 'button', text: t('Replace all'), title: t('All steps go (the sign-in too); the new ones are the recipe’s'), onclick: () => start(true, 0) }),
				el('button', { type: 'button', text: t('Cancel'), onclick: () => placing.replaceChildren() }))
			after.focus()
		}
		for (const [mode, label] of labels) {
			const radio = el('input', { type: 'radio', name: 'harvester-mode', value: mode })
			radio.checked = mode === current
			radio.addEventListener('change', () => choose(mode))
			radios[mode] = radio
			modes.append(el('label', {}, radio, ` ${label} `))
		}
		// Pick again: the pick's mode; a level's links replace that level's, the later ones stay.
		const repick = (target, level, mode) => {
			if (mode === 'tags') {
				choose('tags', t('Click one tag (a chip, a label) in the row or card of one of the links (outlined): the tags alike in each card become a list, {tags}, a tag per entry.', { tags: '{tags}' }), level, target)
			} else if (mode === 'page-value') {
				choose('page-value', t('On a page the links of level {level} open (Browse, then follow one): click a text. It becomes a value of that page (a title, an author, a date).', { level: level + 1 }), level, target)
			} else if (mode === 'page-tags') {
				choose('page-tags', t('On a page the links of level {level} open (Browse, then follow one): click one tag. It and those like it (outlined) become a list, {tags}, a tag per entry.', { level: level + 1, tags: '{tags}' }), level, target)
			} else if (mode === 'value') {
				choose('value', target === 'links'
					? t('Click a text near one of the file links (outlined): in a link, or in its row or card. It becomes a value (a date, a title); click more for more.')
					: t('Click a text near one of the links of level {level} (outlined): in a link, or in its row or card. It becomes a value (a date, a title); click more for more.', { level: level + 1 }), level, target)
			} else if (target === 'follow') {
				choose('follow', level === 0
					? t('Go to the listing (Browse) and click one of the links to follow: they replace level {next}’s.', { next: level + 1 })
					: t('Go to a page of level {level} (Browse) and click one of the links to follow: they replace level {next}’s.', { level, next: level + 1 }), level)
			} else choose(target)
		}
		const test = el('button', {
			type: 'button',
			text: t('Test the recipe'),
			title: t('Walk the recipe here with this browser’s session, without downloading: the pages, the file links and their names'),
			onclick: () => {
				if (testing) send({ type: 'test-stop' })
				else send({ type: 'test', recipe, settings: settings() })
			},
		})
		// As the job runs: a new browser at the recipe's window, the saved job's account (the app
		// adds it; this page never has it), the first file's first bytes fetched.
		const testJob = el('button', {
			type: 'button',
			text: t('Test as the job runs'),
			title: jobId() ? t('A new browser with the job’s stored account and window: the sign-in replayed, the first file’s start fetched') : t('Save the job first: this test signs in with its stored account'),
			onclick: () => send({ type: 'test', recipe, settings: settings(), as_job: true, job: jobId() }),
		})
		testJob.disabled = !jobId()
		const networkBox = el('div', { class: 'harvester-requests', hidden: '' })
		const renderRequests = () => networkBox.replaceChildren(
			el('p', { class: 'harvester-muted', text: requests.length ? t('The page’s requests answered with JSON, GET and POST (newest last). One whose items are the files can be the file links.') : t('No answers in JSON yet: browse the listing, its requests show here.') }),
			el('ul', {}, ...requests.map((request) => el('li', {},
				request.method === 'POST' ? el('strong', { text: 'POST ' }) : '',
				el('code', { text: request.url }), ` ${(request.size / 1000).toFixed(1)} KB (${request.status}) `,
				request.summary ? el('small', { class: 'harvester-muted', text: `${request.summary} ` }) : '',
				el('button', {
					type: 'button',
					text: previews.has(request.id) ? t('Hide') : t('Preview'),
					'aria-expanded': String(previews.has(request.id)),
					onclick: () => {
						if (previews.has(request.id)) previews.delete(request.id)
						else { previews.set(request.id, null); send({ type: 'json-preview', id: request.id }) }
						renderRequests()
					},
				}),
				' ',
				el('button', { type: 'button', text: t('Use as the file links'), onclick: () => send({ type: 'json-pick', id: request.id }) }),
				...requestPreview(request.id)))))
		// What Preview shows of an answer: its JSON indented, scrollable.
		const requestPreview = (id) => {
			if (!previews.has(id)) return []
			const shown = previews.get(id)
			if (shown === null) return [el('p', { class: 'harvester-muted', text: t('Loading…') })]
			if (!shown.kept) return [el('p', { class: 'harvester-muted', text: shown.dropped ? t('This answer is no longer kept: newer answers took its place (the panel keeps some 8 MB of them).') : t('This answer is not kept (larger than 2 MB, or gone): its content cannot be shown.') })]
			return [
				el('pre', { class: 'harvester-preview', text: shown.text }),
				...(shown.truncated ? [el('p', { class: 'harvester-muted', text: t('Only its beginning is shown.') })] : []),
			]
		}
		const networkButton = el('button', {
			type: 'button',
			text: t('Network'),
			title: t('The answers in JSON to the page’s requests (XHR, fetch): a listing a page builds from one'),
			'aria-expanded': 'false',
			onclick: () => {
				networkBox.hidden = !networkBox.hidden
				networkButton.setAttribute('aria-expanded', String(!networkBox.hidden))
				renderRequests()
			},
		})

		// A step of the list, with its switch "optional" (best effort: the job goes on without it)
		// and, for a click that looks like a consent banner's, the hint to make it so; buttons to
		// move it up or down and to remove it; for a fill what it fills in (a value of its own,
		// edited here, or the account's user name, password or one-time code); a list's choice to
		// edit; the address a step waits for, to drop. The recorder holds the steps: each change
		// goes to it, and its recipe comes back (the switch shows at once).
		function renderStep(step, index, count) {
			const edit = (change) => send({ type: 'step-edit', step: index, ...change })
			const mark = played[index]
			const toggle = (optional) => {
				if (optional) step.optional = true
				else delete step.optional
				send({ type: 'optional', step: index, optional })
				renderPanel()
			}
			const box = el('input', { type: 'checkbox', class: 'harvester-optional' })
			box.checked = Boolean(step.optional)
			box.addEventListener('change', () => toggle(box.checked))
			const tool = (text, label, message, usable = true) => {
				const button = el('button', { type: 'button', class: 'harvester-step-tool', text, title: label, 'aria-label': t('{action}: step {number}', { action: label, number: index + 1 }), onclick: () => send({ ...message, step: index }) })
				button.disabled = !usable
				return button
			}
			const tools = el('span', { class: 'harvester-step-tools' },
				tool('↑', t('Move up'), { type: 'step-move', by: -1 }, index > 0),
				tool('↓', t('Move down'), { type: 'step-move', by: 1 }, index < count - 1),
				tool('✕', t('Remove'), { type: 'step-delete' }))
			const details = []
			if (step.action === 'fill') {
				const kind = el('select', { 'aria-label': t('What step {number} fills in', { number: index + 1 }) },
					...[['', t('a value of its own')], ['username', t('the account’s user name')], ['password', t('the account’s password')], ['totp', t('the current one-time code')]]
						.map(([value, text]) => el('option', { value, text })))
				kind.value = step.credential || ''
				kind.addEventListener('change', () => edit({ credential: kind.value }))
				details.push(el('label', {}, `${t('Fills in')} `, kind))
			}
			if ((step.action === 'fill' && !step.credential) || (step.action === 'select' && !Array.isArray(step.value))) {
				const value = el('input', { class: 'harvester-step-value', value: String(step.value || ''), 'aria-label': t('The value of step {number}', { number: index + 1 }) })
				value.addEventListener('change', () => edit({ value: value.value }))
				details.push(value)
			}
			if (step.action === 'select') {
				details.push(el('button', { type: 'button', class: 'harvester-tertiary', text: t('Repeat for each option'), title: t('The steps after this one and the listing are gone through once for each option of the list, its text {choice} in file names and tags', { choice: '{choice}' }), onclick: () => send({ type: 'each', step: index }) }))
			}
			if (step.action === 'each') details.push(eachEditor(step, index))
			if (['click', 'press', 'fill', 'wait'].includes(step.action)) details.push(optionsEditor(step, index, edit))
			if (step.action === 'approve' || step.action === 'handover') details.push(personEditor(step, index))
			if (step.wait && (step.wait.url || step.wait.selector)) {
				const address = step.wait.url
				const shown = step.wait.selector
				const what = address && shown ? t('then waits for an address like {address} and {selector} to show', { address, selector: shown })
					: address ? t('then waits for an address like {address}', { address }) : t('then waits for {selector} to show', { selector: shown })
				details.push(el('small', { class: 'harvester-muted', text: `${what} ` }),
					el('button', { type: 'button', class: 'harvester-tertiary', text: t('wait for the network instead'), onclick: () => edit({ wait: null }) }))
			}
			details.push(timing(step, index, edit))
			details.push(el('button', { type: 'button', class: 'harvester-tertiary', text: t('then wait for an element…'), title: t('A step after this one: the job waits until an element you pick shows (a result, a list)'), onclick: () => pickUntil(index, 'wait') }))
			const classes = ['harvester-step', step.frame && step.frame.length ? 'harvester-framed' : '', mark ? `harvester-step-${mark.state}` : '']
			// The step the test plays now, or the one it failed at (until the next test or edit):
			// clicking that one opens its editor.
			const current = mark && (['playing', 'pausing', 'retrying'].includes(mark.state) || (mark.state === 'failed' && !testing))
			if (current) classes.push('harvester-step-current')
			// Each step a card of its own, its number first (the list's, for screen readers), so that
			// one step is told from the next at a glance.
			const head = el('div', { class: 'harvester-step-head' },
				el('span', { class: 'harvester-step-badge', 'aria-hidden': 'true', text: String(index + 1) }),
				el('span', { class: 'harvester-step-text', text: describe(step) }),
				mark ? stepMark(mark) : '',
				tools)
			const switches = [
				mailCode(step, index),
				phoneCode(step, index),
				// An approval or a handover is never optional: its until says when it is not needed.
				['approve', 'handover'].includes(step.action) ? '' : el('label', { class: 'harvester-optional-label', title: t('Best effort: when it fails (not there, not visible), the job waits a few seconds at most and goes on without it') }, box, ` ${t('optional')}`),
				!step.optional && looksLikeConsent(step)
					? el('button', { type: 'button', class: 'harvester-tertiary harvester-hint', text: t('make optional?'), title: t('A consent banner often shows only on the first visit'), onclick: () => toggle(true) })
					: '',
			].filter(Boolean)
			const item = el('li', { class: classes.filter(Boolean).join(' '), 'data-step': String(index), 'data-action': step.action || '' },
				head,
				switches.length ? el('div', { class: 'harvester-step-switches' }, ...switches) : '',
				details.length ? el('div', { class: 'harvester-step-details' }, ...details) : '')
			if (mark && mark.state === 'failed' && !testing) {
				item.title = t('The test failed here: click to change its pause or retries')
				item.addEventListener('click', (event) => {
					if (event.target.closest('button, input, select, summary, label, details')) return
					editing = index
					focusEditor = true
					renderPanel()
				})
			}
			return item
		}

		// A click's kind (click, double-click, right-click); a fill typed key by key; the answer to a
		// dialog a click or a press opens (OK, with a prompt's text, or Cancel: by default); a wait's
		// state, text and time.
		function optionsEditor(step, index, edit) {
			const number = { number: index + 1 }
			const parts = []
			if (step.action === 'click') {
				const kind = el('select', { 'aria-label': t('How step {number} clicks', number) },
					el('option', { value: 'click', text: t('click') }), el('option', { value: 'double', text: t('double-click') }), el('option', { value: 'right', text: t('right-click') }))
				kind.value = step.count === 2 ? 'double' : step.button === 'right' ? 'right' : 'click'
				kind.addEventListener('change', () => edit({ click: kind.value }))
				parts.push(kind)
			}
			if (step.action === 'fill') {
				const box = el('input', { type: 'checkbox' })
				box.checked = Boolean(step.typed)
				box.addEventListener('change', () => edit({ typed: box.checked }))
				parts.push(el('label', { title: t('For a field that ignores a value set at once, or a code split into boxes') }, box, ` ${t('type key by key')}`))
			}
			if (step.action === 'click' || step.action === 'press') {
				const answer = el('select', { 'aria-label': t('How step {number} answers a dialog it opens', number) },
					el('option', { value: '', text: t('a dialog it opens: Cancel') }), el('option', { value: 'accept', text: t('a dialog it opens: OK') }))
				answer.value = step.dialog === 'accept' ? 'accept' : ''
				answer.addEventListener('change', () => edit({ dialog: answer.value || null }))
				parts.push(answer)
				if (step.dialog === 'accept') {
					const prompt = el('input', { class: 'harvester-step-value', value: step.prompt || '', placeholder: t('none'), 'aria-label': t('What step {number} types into a prompt', number) })
					prompt.addEventListener('change', () => edit({ prompt: prompt.value }))
					parts.push(el('label', {}, `${t('typing')} `, prompt))
				}
			}
			if (step.action === 'wait') {
				const state = el('select', { 'aria-label': t('What step {number} waits for', number) },
					el('option', { value: 'visible', text: t('until it shows') }), el('option', { value: 'hidden', text: t('until it is gone') }))
				state.value = step.state === 'hidden' ? 'hidden' : 'visible'
				state.addEventListener('change', () => edit({ state: state.value }))
				const text = el('input', { class: 'harvester-step-value', value: step.text || '', placeholder: t('any'), 'aria-label': t('The text the element of step {number} holds', number) })
				text.addEventListener('change', () => edit({ text: text.value }))
				const seconds = el('input', { type: 'number', min: '1', max: '300', step: '1', class: 'harvester-step-number', value: String(step.timeout || 30), 'aria-label': t('How long step {number} waits (seconds)', number) })
				seconds.addEventListener('change', () => {
					const value = Math.round(Number(seconds.value))
					if (value >= 1 && value <= 300) edit({ timeout: value })
					else seconds.value = String(step.timeout || 30)
				})
				parts.push(state, el('label', {}, ` ${t('with the text')} `, text), el('label', {}, ` ${t('at most')} `, seconds, ' s'))
			}
			return el('span', { class: 'harvester-step-options' }, ...parts.flatMap((part) => [part, ' ']))
		}

		// A step that goes through choices: its fixed values (empty: the options the page offers)
		// and a pattern on the options' texts.
		function eachEditor(step, index) {
			const values = el('input', { class: 'harvester-step-value', value: Array.isArray(step.values) ? step.values.join(', ') : '', placeholder: t('every option'), 'aria-label': t('The values of step {number}, separated by commas', { number: index + 1 }) })
			const pattern = el('input', { class: 'harvester-step-value', value: step.pattern || '', placeholder: t('all of them'), spellcheck: 'false', 'aria-label': t('Only the options whose text matches (a pattern)') })
			const edit = () => send({ type: 'each', step: index, values: values.value.trim() ? values.value.split(',').map((value) => value.trim()).filter(Boolean) : 'options', pattern: pattern.value })
			values.addEventListener('change', edit)
			pattern.addEventListener('change', edit)
			return el('span', {}, el('label', {}, `${t('Values')} `, values), ' ', el('label', {}, `${t('Only options matching')} `, pattern))
		}

		// An approval's or a handover's label, an approval's wait, and the address and element the
		// page shows once the person is through (a handover's optional): typed, this page's address,
		// or an element picked on the page.
		function personEditor(step, index) {
			const edit = (change) => send({ type: 'person-edit', step: index, ...change })
			const until = step.until || {}
			const number = { number: index + 1 }
			const input = (value, label) => el('input', { class: 'harvester-step-value', value: value || '', placeholder: t('none'), spellcheck: 'false', 'aria-label': label })
			const label = input(step.label, t('What you are asked, step {number}', number))
			label.maxLength = 100
			label.addEventListener('change', () => { if (label.value.trim()) edit({ label: label.value.trim() }) })
			const minutes = el('input', { type: 'number', min: '0.5', max: '30', step: '0.5', class: 'harvester-step-number', value: String((step.wait || 600) / 60), 'aria-label': t('How long the job waits for you (minutes), step {number}', number) })
			minutes.addEventListener('change', () => {
				const seconds = Math.round(Number(minutes.value) * 60)
				if (seconds >= 30 && seconds <= 1800) edit({ wait: seconds })
				else minutes.value = String((step.wait || 600) / 60)
			})
			const address = input(until.url, t('The address it waits for (a pattern), step {number}', number))
			address.addEventListener('change', () => edit({ url: address.value }))
			const element = input(until.selector, t('The element it waits for, step {number}', number))
			element.addEventListener('change', () => edit({ selector: element.value }))
			return el('div', { class: 'harvester-person-step' },
				el('label', {}, `${t('Asks')} `, label),
				step.action === 'approve' ? el('label', {}, ` ${t('for up to')} `, minutes, ` ${t('min')}`) : '',
				el('span', { class: 'harvester-muted', text: step.action === 'approve' ? t('Goes on once the page shows:') : t('Not needed once the page shows (optional):') }),
				el('label', {}, `${t('Address')} `, address),
				el('button', { type: 'button', class: 'harvester-tertiary', text: t('this page’s address'), onclick: () => edit({ here: true }) }),
				el('label', {}, `${t('Element')} `, element),
				el('button', { type: 'button', class: 'harvester-tertiary', text: t('Pick an element'), onclick: () => pickUntil(index) }))
		}

		// What the test did with a step: playing (its attempt, when it has more), pausing (a
		// countdown), trying again, passed, skipped (optional), failed, not played (the session).
		function stepMark(mark) {
			const left = mark.ends ? Math.max(0, Math.ceil((mark.ends - Date.now()) / 1000)) : 0
			const attempt = { attempt: mark.attempt, of: mark.of, left }
			const [sign, text] = {
				playing: ['▶', mark.of > 1 ? t('playing (attempt {attempt} of {of})', attempt) : t('playing')],
				pausing: ['⏸', t('pausing {left} s', attempt)],
				retrying: ['↻', t('attempt {attempt} of {of} in {left} s', attempt)],
				passed: ['✓', t('passed')],
				skipped: ['–', t('skipped (optional)')],
				failed: ['✗', t('failed')],
				session: ['↷', t('not played (signed in)')],
				stopped: ['■', t('stopped')],
			}[mark.state] || ['', '']
			return el('span', { class: 'harvester-step-mark', title: mark.why || '' }, glyph(sign), `${text} `)
		}

		// A step's pause before it and its retries: the editor of its timing (closed unless set,
		// or opened from the failed step of a test).
		function timing(step, index, edit) {
			const retry = step.retry || null
			const number = (value, label, max, stepping) => el('input', {
				type: 'number', min: '0', max: String(max), step: stepping, value, class: 'harvester-step-number', 'aria-label': t('{setting} of step {number}', { setting: label, number: index + 1 }),
			})
			const pause = number(step.pause ? String(step.pause) : '', t('The pause before (seconds)'), 60, '0.5')
			pause.placeholder = t('none')
			pause.addEventListener('change', () => {
				const seconds = Number(pause.value)
				if (!pause.value || seconds === 0) {
					delete step.pause
					edit({ pause: null })
				} else if (seconds > 0 && seconds <= 60) {
					step.pause = seconds
					edit({ pause: seconds })
				} else pause.value = step.pause ? String(step.pause) : ''
			})
			const times = number(retry ? String(retry.times) : '0', t('Tries again'), 10, '1')
			const delay = number(String(retry && retry.delay !== undefined ? retry.delay : 2), t('The delay between tries (seconds)'), 60, '0.5')
			const setRetry = () => {
				const count = Number(times.value || 0)
				const seconds = Number(delay.value === '' ? 2 : delay.value)
				if (count === 0) {
					delete step.retry
					edit({ retry: null })
				} else if (Number.isInteger(count) && count >= 1 && count <= 10 && seconds >= 0 && seconds <= 60) {
					step.retry = { times: count, delay: seconds }
					edit({ retry: step.retry })
				} else {
					times.value = retry ? String(retry.times) : '0'
					delay.value = String(retry && retry.delay !== undefined ? retry.delay : 2)
				}
			}
			times.addEventListener('change', setRetry)
			delay.addEventListener('change', setRetry)
			const set = [step.pause ? t('pause {seconds} s', { seconds: step.pause }) : '', retry ? t('retry {times}×', { times: retry.times }) : ''].filter(Boolean).join(', ')
			const box = el('details', { class: 'harvester-step-timing' },
				el('summary', { text: set || t('pause, retry'), title: t('Wait before this step, or try it again when it fails') }),
				el('label', {}, `${t('Pause before it')} `, pause, ' s'),
				el('label', { title: t('When the step fails (its element not there in time, its wait not met), try it again this many times') }, ` ${t('Try again')} `, times, ` ${t('times')}`),
				el('label', {}, `, ${t('every')} `, delay, ' s'))
			box.open = editing === index
			if (editing === index && focusEditor) {
				focusEditor = false
				setTimeout(() => { box.scrollIntoView({ block: 'nearest' }); pause.focus() })
			}
			return box
		}

		// A test's step event: the step's mark (a pause's and a retry's end counted down here).
		function stepEvent(data) {
			if (!testing) return
			played[data.number - 1] = { ...data, ends: data.seconds !== undefined && ['pausing', 'retrying'].includes(data.state) ? Date.now() + data.seconds * 1000 : 0 }
			renderPanel()
		}
		const countdown = setInterval(() => {
			if (!document.body.contains(panel)) clearInterval(countdown)
			for (const node of panel.querySelectorAll('li.harvester-step-pausing, li.harvester-step-retrying')) {
				const mark = played[Number(node.dataset.step)]
				const shown = node.querySelector('.harvester-step-mark')
				if (mark && shown) shown.replaceWith(stepMark(mark))
			}
		}, 500)

		// A code typed into a field (a one-time code's, or digits) may come by e-mail instead: the
		// job then waits for the message in the account's mailbox for codes and types its code.
		function mailCode(step, index) {
			const code = step.action === 'mail-code'
			if (!code && !(step.action === 'fill' && (step.credential === 'totp' || /^\d{4,8}$/.test(String(step.value || ''))))) return ''
			const from = el('input', { class: 'harvester-pattern', value: step.from || '', placeholder: t('Sender, e.g. no-reply@shop\\.example'), 'aria-label': t('Sender (a pattern)') })
			const subject = el('input', { class: 'harvester-pattern', value: step.subject || '', placeholder: t('Subject, e.g. code|Code'), 'aria-label': t('Subject (a pattern)') })
			const use = (on) => {
				if (on) {
					Object.assign(step, { action: 'mail-code', from: from.value, subject: subject.value })
					delete step.credential
					delete step.value
				} else {
					step.action = 'fill'
					step.credential = 'totp'
					for (const key of ['from', 'subject', 'regex', 'wait']) delete step[key]
				}
				send(on ? { type: 'mail-code', step: index, from: from.value, subject: subject.value } : { type: 'mail-code', step: index, off: true })
				renderPanel()
			}
			return el('details', code ? { class: 'harvester-mail-code', open: '' } : { class: 'harvester-mail-code' },
				el('summary', { text: code ? t('code from e-mail') : t('code from e-mail?') }),
				el('small', { class: 'harvester-muted', text: t('The job waits up to 3 minutes for a new message of this sender and subject in the account’s mailbox for codes, and types its code (the first number of 6 to 8 digits).') }),
				field(t('Sender (pattern)'), from), field(t('Subject (pattern)'), subject),
				el('button', { type: 'button', text: code ? t('Change') : t('Use the code from e-mail'), onclick: () => use(true) }),
				code ? el('button', { type: 'button', text: t('Back to a one-time code'), onclick: () => use(false) }) : '')
		}

		// A code typed into a field (a one-time code's, or digits) may come to the phone instead (an
		// SMS, an app the job has no secret of): the job then asks you for it on the jobs page.
		function phoneCode(step, index) {
			const code = step.action === 'ask-code'
			if (!code && !(step.action === 'fill' && (step.credential === 'totp' || /^\d{4,8}$/.test(String(step.value || ''))))) return ''
			const label = el('input', { class: 'harvester-step-value', value: step.label || '', placeholder: t('SMS code'), maxlength: '100', 'aria-label': t('Where the code comes from') })
			const use = (on) => {
				if (on) {
					Object.assign(step, { action: 'ask-code', label: label.value.trim() || t('SMS code') })
					delete step.credential
					delete step.value
				} else {
					step.action = 'fill'
					step.credential = 'totp'
					delete step.label
				}
				send(on ? { type: 'ask-code', step: index, label: step.label } : { type: 'ask-code', step: index, off: true })
				renderPanel()
			}
			return el('details', code ? { class: 'harvester-mail-code', open: '' } : { class: 'harvester-mail-code' },
				el('summary', { text: code ? t('code from the phone') : t('code from the phone?') }),
				el('small', { class: 'harvester-muted', text: t('When the job comes to this step, it shows a field for the code on the jobs page and notifies you, then waits up to 10 minutes for you to type the code you got (an SMS, a call, an app).') }),
				field(t('Where the code comes from'), label),
				el('button', { type: 'button', text: code ? t('Change') : t('Ask me for the code'), onclick: () => use(true) }),
				code ? el('button', { type: 'button', text: t('Back to a one-time code'), onclick: () => use(false) }) : '')
		}

		// What a step of the test asks you now (a code from the phone), until its next step event.
		let asking = null
		function askingLine() {
			if (!testing || !asking) return ''
			if (asking.kind !== 'code') return el('p', { class: 'harvester-asking', text: t('{label}: approve it on your phone or in the app. The job goes on once the site shows it went through.', { label: asking.label }) })
			const input = el('input', { class: 'harvester-code', autocomplete: 'one-time-code', spellcheck: 'false', maxlength: '64', 'aria-label': t('Enter the code from {label}', { label: asking.label }) })
			return el('form', {
				class: 'harvester-asking',
				onsubmit: (event) => {
					event.preventDefault()
					if (!input.value.trim()) return
					send({ type: 'test-code', code: input.value.trim() })
					asking = null
					renderPanel()
				},
			}, el('label', {}, el('span', { text: t('Enter the code from {label}', { label: asking.label }) }), input),
			el('button', { class: 'primary', type: 'submit', text: t('Send') }))
		}

		function renderPanel() {
			test.textContent = testing ? t('Stop the test') : t('Test the recipe')
			testJob.hidden = testing
			panel.replaceChildren(
				el('div', { class: 'harvester-level-head' }, el('h3', { text: t('Steps') })),
				leaks,
				warnings.length ? el('ul', { class: 'harvester-error harvester-warnings' }, ...warnings.map((warning) => el('li', { text: warning }))) : '',
				el('ol', { class: 'harvester-step-list' }, ...(recipe.steps || []).map((step, index, all) => renderStep(step, index, all.length))),
				el('div', { class: 'harvester-level-head' }, el('h3', { text: t('Listing') }),
					el('button', { type: 'button', text: t('Undo pick'), title: t('Take back the last change of the picks'), onclick: () => send({ type: 'undo-pick' }) })),
				el('p', { text: recipe.start || ((recipe.steps || []).length ? t('(where the steps end)') : t('(the page where you pick)')) }),
				...(recipe.follow || []).map((spec, level) =>
					renderLevel(t('Level {level}: links to follow', { level: level + 1 }), spec, proposals[`follow${level}`], send, 'follow', level, suggestions, repick)),
				recipe.links && (recipe.links.selector || recipe.links.kind === 'json')
					? renderLevel(t('File links'), recipe.links, proposals.links, send, 'links', 0, suggestions, repick)
					: el('p', { text: t('File links: not picked yet.') }),
				recipe.next && recipe.next.kind === 'scroll'
					? renderScrolling(recipe.next, send)
					: recipe.next && recipe.next.selector
						? renderLevel(t('Next page'), recipe.next, proposals.next, send, 'next', Number(recipe.next.level || 0), suggestions, repick)
						: el('p', {}, t('Next page: none.'), ' ', el('button', {
							type: 'button',
							text: t('Read it as it is scrolled'),
							title: t('For a listing that loads more as it is scrolled: the job reads what it shows, then scrolls for more, a batch at a time (each a page), and stops where the run stops, not after loading it all. Replaces a scroll step at the steps’ end.'),
							onclick: () => send({ type: 'next-kind', kind: 'scroll' }),
						})),
				testing ? el('p', { class: 'harvester-muted', text: t('Testing: the browser shows the job’s way through the site…') }) : '',
				askingLine(),
				tested && !testing ? renderTest(tested) : '')
		}

		// Clear picks takes them all at once: Undo (the recorder's undo of a pick) brings them back.
		const cleared = el('div', { class: 'harvester-cleared', role: 'status' })
		let clearedTimer = null
		function clearPicks() {
			recipe = { steps: recipe.steps }
			send({ type: 'clear' })
			clearTimeout(clearedTimer)
			cleared.replaceChildren(el('span', { text: t('Picks cleared.') }),
				el('button', { type: 'button', class: 'harvester-tertiary', text: t('Undo'), onclick: () => { send({ type: 'undo-pick' }); cleared.replaceChildren() } }))
			clearedTimer = setTimeout(() => cleared.replaceChildren(), 15000)
		}

		function close(keep) {
			socket.close()
			if (keep) {
				textarea.value = JSON.stringify(recipe, null, 2)
				apply(suggestions)
			}
			root.replaceChildren(page)
		}

		// The recorder starts with the form's recipe, to change its steps and picks there; with steps,
		// in Browse (recording asks where the new ones go).
		socket.addEventListener('open', () => {
			send({ type: 'load', recipe })
			if (!placed) send({ type: 'mode', mode: 'browse' })
		})
		socket.addEventListener('message', (event) => {
			if (typeof event.data !== 'string') return // a frame: the screen shows it (wireScreen)
			const data = JSON.parse(event.data)
			if (cookies.handle(data)) return
			if (data.type === 'frame') { if (!left(screen, socket)) screen.frame(data.data) }
			else if (data.type === 'cursor') screen.style.cursor = data.cursor
			else if (data.type === 'url') url.value = data.url
			else if (data.type === 'error') { message.textContent = shown(data.message, data.message_l10n); screen.say(message.textContent) }
			else if (data.type === 'viewport') screen.resized(data)
			else if (data.type === 'network') network.show(data)
			else if (data.type === 'test-started') { testing = true; tested = null; played = {}; editing = null; playedShape = shape(); renderPanel(); announce(t('Testing: the browser shows the job’s way through the site…')) }
			else if (data.type === 'test-step') { asking = null; stepEvent(data) }
			else if (data.type === 'test-asking') { asking = data; renderPanel() }
			else if (data.type === 'until-picked' && beforeUntil) { const back = beforeUntil; beforeUntil = null; choose(back) }
			else if (data.type === 'test') {
				testing = false
				tested = data.result
				// A step still under way when the test ended was cut short by the stop, or by the end.
				for (const [index, mark] of Object.entries(played)) {
					if (!['playing', 'pausing', 'retrying'].includes(mark.state)) continue
					if (data.result.ended === 'stopped') mark.state = 'stopped'
					else delete played[index]
				}
				renderPanel()
				// The outcome where it is seen: the drawer opened in a full window, the panel scrolled.
				container.classList.add('harvester-drawer-open')
				const result = panel.querySelector('.harvester-test')
				if (result) result.scrollIntoView({ block: 'nearest' })
				announce(testSummary(data.result).textContent)
			}
			else if (data.type === 'where') showWhere(data.frame)
			else if (data.type === 'warning') leaks.append(el('p', { text: shown(data.message, data.message_l10n) }))
			else if (data.type === 'requests') { requests = data.items; if (!networkBox.hidden) renderRequests() }
			else if (data.type === 'request-body') { if (previews.has(data.id)) { previews.set(data.id, data); renderRequests() } }
			else if (data.type === 'recipe') {
				// The steps and picks are the recorder's (it started with the form's).
				recipe = { ...recipe, ...data.recipe }
				if (!data.recipe.next) delete recipe.next
				if (shape() !== playedShape) { played = {}; editing = null }
				proposals = data.proposals
				warnings = (data.warnings || []).map((warning, index) => shown(warning, (data.warnings_l10n || [])[index]))
				message.textContent = ''
				renderPanel()
			}
		})
		socket.addEventListener('close', () => { message.textContent ||= t('The recorder’s browser closed.'); screen.say(message.textContent) })

		const box = wireScreen(screen, send, socket)
		const container = el('div', { class: 'harvester-recorder' })
		const drawer = el('button', {
			class: 'harvester-drawer-switch',
			text: t('Recipe'),
			title: t('Show or hide the steps and picks (in a full window)'),
			onclick: () => container.classList.toggle('harvester-drawer-open'),
		})
		container.append(
			el('h2', { text: t('Recorder') }),
			el('p', { text: t('Sign in and go to the listing as you would (passwords are not recorded: the job uses its account). Then pick the links to follow (if the files are a level deeper) and the file links: their patterns are proposed, the matches outlined. Test the recipe to see what the job would find.') }),
			overlay(
				el('div', { class: 'harvester-toolbar' },
					...navigation(send),
					url,
					el('button', { type: 'button', text: t('Go'), onclick: () => send({ type: 'goto', url: url.value }) }),
					el('button', { type: 'button', text: t('Undo step'), onclick: () => send({ type: 'undo' }) }),
					el('button', { type: 'button', text: t('Clear picks'), onclick: clearPicks }),
					fullWindow(container, box, send),
					cookies.button,
					networkButton,
					drawer,
					test,
					testJob,
					// Done and Cancel together at the end, never one of them alone on a line.
					el('span', { class: 'harvester-toolbar-end' },
						el('button', { class: 'primary', text: t('Done'), onclick: () => close(true) }),
						el('button', {
							text: t('Cancel'),
							onclick: async () => {
								if (canonical(recipe) === opened || await ask(t('Leave the recorder without the changes to the recipe?'), t('Leave'), true)) close(false)
							},
						}))),
				modes, placing, cleared, modeHelp, el('div', { class: 'harvester-toolbar harvester-add-steps' }, scroll, approve, handover, addHint), where, network, message, cookies.box, networkBox),
			el('div', { class: 'harvester-stage' }, box, panel))
		root.replaceChildren(container)
		renderPanel()
		url.addEventListener('keydown', (event) => { if (event.key === 'Enter') send({ type: 'goto', url: url.value }) })
		url.focus()
	}

	// The values a source offers for the job's Tags ({tags}: a list gives a tag per entry), as
	// buttons that add the value to the field's tags.
	function tagValues(input, names) {
		if (!names.length) return ''
		const add = (name) => {
			const tags = input.value.split(',').map((tag) => tag.trim()).filter(Boolean)
			input.value = [...new Set([...tags, `{${name}}`])].join(', ')
			input.focus()
		}
		return el('div', { class: 'harvester-values harvester-suggestions' },
			el('small', { class: 'harvester-muted', text: `${t('Add:')} ` }),
			...names.map((name) => el('button', { type: 'button', class: 'harvester-chip', text: `{${name}}`, title: t('A list (a page’s tags) gives a tag per entry, at most 20'), onclick: () => add(name) })))
	}

	// Values to pick for a field that takes others too, all of them as buttons below it (a value,
	// or { value, label } shown by its label). Not a datalist: browsers list only its entries
	// that match what the field holds, so a field filled with one of them offered that one alone.
	function suggestionChips(input, suggestions) {
		const chips = suggestions.map((suggestion) => {
			const { value, label } = typeof suggestion === 'object' ? suggestion : { value: String(suggestion), label: '' }
			const chip = el('button', {
				type: 'button',
				class: 'harvester-chip',
				text: label ? said(label) : (value === '' ? t('(empty)') : value),
				title: value,
				onclick: () => {
					input.value = value
					// The field's checks and readable size follow, as when typed.
					input.dispatchEvent(new Event('input', { bubbles: true }))
					input.focus()
				},
			})
			chip.dataset.value = value
			return chip
		})
		// The chip of the value the field holds is marked.
		const mark = () => chips.forEach((chip) => chip.setAttribute('aria-pressed', String(chip.dataset.value === String(input.value))))
		input.addEventListener('input', mark)
		mark()
		return el('div', { class: 'harvester-values harvester-suggestions' }, el('small', { class: 'harvester-muted', text: `${t('Pick:')} ` }), ...chips)
	}

	// The input of an option, after its kind: an address, a pattern or a template (monospace), a
	// number with its bounds, text.
	function optionInput(option, current) {
		const number = typeof option.default === 'number'
		const attributes = { value: current, type: option.kind === 'url' ? 'url' : number ? 'number' : 'text', spellcheck: 'false' }
		if (option.placeholder) attributes.placeholder = option.placeholder
		if (number && option.minimum !== null && option.minimum !== undefined) attributes.min = String(option.minimum)
		if (number && option.maximum !== null && option.maximum !== undefined) attributes.max = String(option.maximum)
		if (['regex', 'template'].includes(option.kind)) attributes.class = 'harvester-code'
		return el('input', attributes)
	}

	// What an option shows below its input: a pattern's check as typed, a template's values to
	// insert at the caret, an address's check.
	function optionHelp(option, input) {
		if (option.kind === 'regex') {
			const verdict = el('small', { class: 'harvester-check-result' })
			const check = () => {
				if (!input.value) {
					verdict.textContent = ''
					return
				}
				try {
					// Python's named groups (?P<name>) as JavaScript writes them.
					new RegExp(input.value.replace(/\(\?P</g, '(?<'))
					verdict.replaceChildren(glyph('✓'), t('a valid pattern'))
					verdict.classList.remove('harvester-error')
				} catch (e) {
					verdict.replaceChildren(glyph('✗'), e.message.replace(/^Invalid regular expression: /, ''))
					verdict.classList.add('harvester-error')
				}
			}
			input.addEventListener('input', check)
			check()
			return verdict
		}
		if (option.kind === 'url') {
			const verdict = el('small', { class: 'harvester-check-result' })
			const check = () => {
				const bad = input.value && !/^https?:\/\/[^/\s]+/.test(input.value)
				verdict.replaceChildren(...(bad ? [glyph('✗'), t('an address starting with https://')] : []))
				verdict.classList.toggle('harvester-error', Boolean(bad))
			}
			input.addEventListener('input', check)
			check()
			return verdict
		}
		if (option.kind === 'template' && option.values && option.values.length) {
			const insert = (name) => {
				const at = input.selectionStart ?? input.value.length
				const end = input.selectionEnd ?? at
				input.value = `${input.value.slice(0, at)}{${name}}${input.value.slice(end)}`
				input.focus()
				input.setSelectionRange(at + name.length + 2, at + name.length + 2)
			}
			return el('div', { class: 'harvester-values' }, el('small', { class: 'harvester-muted', text: `${t('Insert:')} ` }),
				...option.values.map((name) => el('button', { type: 'button', class: 'harvester-chip', text: `{${name}}`, onclick: () => insert(name) })))
		}
		return null
	}

	// The folded groups of a job's options (an option's group, from the server).
	const GROUPS = () => ({
		browser: t('Browser and connection'),
		files: t('Files and sizes'),
		runs: t('Repeated runs'),
		links: t('Linked files'),
	})

	// An option's title: "Through the proxy" in the admin's name for it, the others as the
	// source gives them.
	const optionTitle = (key, option) => (key === 'home' ? t('Through {name}', { name: proxyName(option.proxy) }) : said(option.title))

	// The sources whose address is a web page to find in the browser first (Browse).
	const BROWSED = ['gallery', 'media', 'feed', 'releases']
	// What a try says of each file (tryout.py's states).
	const TRY_STATES = () => ({
		fetch: t('fetched this run'),
		later: t('in a later run (Files per run)'),
		known: t('already in the job’s history'),
		type: t('skipped: not of the job’s file types'),
		size: t('skipped: outside the job’s sizes'),
		problem: t('a problem'),
	})

	// Try the address (every type but a website, whose recorder tests its recipe): the job's
	// listing once as the form holds it, nothing downloaded or saved (POST /api/try); body() is
	// the job as Save sends it, jobId() the saved job's (its history and account), the account's
	// fields as typed go with it; fill(key, value) puts a value it offers into an option's field.
	// The outcome in a persistent live region, a failure as an alert.
	function tryPanel(source, body, jobId, credentials, fill) {
		if (source.name === 'site') return ''
		const label = source.name === 'mail' ? t('Try the mailbox') : source.name === 'remote' ? t('Try the remote') : t('Try the address')
		const result = el('div', { class: 'harvester-try-result', role: 'status' })
		const failure = el('div', { class: 'harvester-error', role: 'alert' })
		const button = el('button', {
			type: 'button',
			text: label,
			title: t('List once what the job would fetch, as the form holds it: nothing is downloaded or saved'),
			onclick: async () => {
				if (button.disabled) return
				button.disabled = true
				button.textContent = t('Trying…')
				button.setAttribute('aria-busy', 'true')
				failure.replaceChildren()
				result.replaceChildren(el('p', { class: 'harvester-muted', text: t('Trying… (at most a minute)') }))
				try {
					showTry(await api('POST', '/try', { job: body(), id: jobId(), account: credentials.account() }), result, failure, fill)
				} catch (e) {
					result.replaceChildren()
					failure.replaceChildren(el('p', { text: e.message }))
				} finally {
					button.disabled = false
					button.textContent = label
					button.removeAttribute('aria-busy')
				}
			},
		})
		return el('section', { class: 'harvester-try' },
			el('h3', { text: label }),
			el('p', { class: 'harvester-muted', text: t('What a run would fetch now, with the file names and tags it would give, before you save: the listing once, with the account typed or saved, nothing downloaded.') }),
			button, failure, result)
	}

	// A try's answer: its outcome in one line, the first files with their names, tags and what a
	// run would do with them, what the source said (a mailbox's messages); or why it failed, with
	// the folders a mailbox has when it has not the job's, to take one (fill).
	function showTry(answer, result, failure, fill) {
		const notes = answer.notes && answer.notes.length
			? [el('h4', { text: t('What the listing said') }),
				el('ul', { class: 'harvester-try-notes' }, ...answer.notes.map((note, index) => el('li', { text: shown(note, (answer.notes_l10n || [])[index]) })))]
			: []
		if (!answer.ok) {
			const folders = answer.folders && answer.folders.length && fill
				? [el('div', { class: 'harvester-values harvester-try-folders' },
					el('small', { class: 'harvester-muted', text: `${t('The mailbox’s folders, the closest first (click one to take it):')} ` }),
					...answer.folders.map((folder) => el('button', { type: 'button', class: 'harvester-chip', text: folder, onclick: () => fill('folder', folder) })))]
				: []
			result.replaceChildren(...folders, ...notes)
			failure.replaceChildren(
				el('p', { class: 'harvester-test-summary harvester-test-failed' }, glyph('✗'), t('The try failed: {error}', { error: shown(answer.error, answer.error_l10n) })),
				...(answer.hint ? [el('p', { text: shown(answer.hint, answer.hint_l10n) })] : []))
			return
		}
		const states = TRY_STATES()
		const files = answer.items.map((item) => el('li', {},
			el('code', { text: item.path || item.url }),
			el('span', { class: `harvester-try-state harvester-try-${item.state}`, text: states[item.state] || item.state }),
			item.pending ? el('small', { class: 'harvester-muted', text: t('named when downloaded: the name shown stands in') }) : '',
			item.tags.length ? el('small', { text: t('Tags: {tags}', { tags: item.tags.join(', ') }) }) : '',
			item.problem ? el('small', { class: 'harvester-error', text: shown(item.problem, item.problem_l10n) }) : ''))
		result.replaceChildren(
			el('p', { class: `harvester-test-summary ${answer.found ? 'harvester-test-ok' : 'harvester-test-empty'}` },
				glyph(answer.found ? '✓' : '–'), t('Tried in {seconds} s: {outcome}', { seconds: answer.seconds, outcome: shown(answer.outcome, answer.outcome_l10n) })),
			files.length ? el('ul', { class: 'harvester-try-items' }, ...files) : '',
			answer.more ? el('p', { class: 'harvester-muted', text: n('and %n more file', 'and %n more files', answer.more) }) : '',
			answer.running ? el('p', { class: 'harvester-muted', text: t('The listing goes on in the background until it stops; you can try again once it has.') }) : '',
			...notes)
	}

	// A size for people, in units of 1000 (as the server's size_text): 512 B, 3.4 MB.
	function sizeText(size) {
		let value = Number(size) || 0
		for (const unit of ['B', 'KB', 'MB', 'GB']) {
			if (value < 1000 || unit === 'GB') return unit === 'B' ? `${value.toFixed(0)} ${unit}` : `${value.toFixed(1)} ${unit}`
			value /= 1000
		}
		return `${value.toFixed(1)} TB`
	}

	// The files a job saved (GET /api/jobs/<id>/files): their paths and tags or labels, the newest
	// first, filtered by one.
	async function renderJobFiles(root, job, label = '') {
		const back = el('button', { type: 'button', text: t('Back to the jobs'), onclick: () => show(root) })
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		let listed = { files: [], labels: [] }
		try {
			listed = await api('GET', `/jobs/${job.id}/files${label ? `?label=${encodeURIComponent(label)}` : ''}`)
		} catch (e) {
			error.textContent = e.message
		}
		const filter = el('select', { onchange: () => renderJobFiles(root, job, filter.value) },
			el('option', { value: '', text: t('All files') }),
			...listed.labels.map((name) => el('option', { value: name, text: name })))
		filter.value = label
		root.replaceChildren(el('div', { class: 'harvester-job-files' },
			el('div', { class: 'harvester-header' }, el('h2', { text: t('Files of {name}', { name: job.name }) }), back),
			error,
			listed.labels.length ? field(t('Tag or label'), filter) : '',
			listed.files.length
				? el('ul', { class: 'harvester-file-list' }, ...listed.files.map((file) => el('li', {},
					el('code', { text: file.path || t('(where unknown)') }),
					file.at ? el('small', { class: 'harvester-muted', text: when(file.at) }) : '',
					...file.tags.map((tag) => el('span', { class: 'harvester-chip', text: tag })))))
				: el('p', { class: 'harvester-muted', text: t('No files recorded yet.') })))
		back.focus()
	}

	// Harvester's private library: encrypted on the server, opened to this browser by a session.
	// Its token is kept here, in memory only (sent as X-Harvester-Library), and where AppAPI's
	// proxy passes cookies (state.cookie) in an HttpOnly cookie too: the files' own addresses then
	// work in an <img> or <video>. Without the cookie, pictures are fetched with the token into
	// blob: addresses, and a video, a sound or a PDF gets a ticket that opens that one file.
	const PROXY_BASE = API.replace(/\/api$/, '')
	const library = { token: '', cookie: false, blobs: [] }
	const libraryApi = (method, path, body) => api(method, path, body, { 'X-Harvester-Library': library.token, 'X-Harvester-Base': PROXY_BASE })
	const isPicture = (entry) => /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(entry.type)
	const kindIcon = (entry) => entry.dir ? '📁' : isPicture(entry) ? '🖼' : entry.type.startsWith('video/') ? '🎞' : entry.type.startsWith('audio/') ? '🎵' : entry.type === 'application/pdf' ? '📄' : '📎'
	// An upload's pieces (each a PUT through AppAPI's proxy).
	const UPLOAD_PIECE = 8 * 1024 * 1024

	// A file's address for an <img>, <video>, <audio>, <iframe> or a download (see above).
	async function libraryAddress(entry, { thumbnail = false, download = false } = {}) {
		const path = `/library/files/${entry.id}${thumbnail ? '/thumbnail' : ''}`
		const query = download ? 'download=1' : ''
		if (library.cookie) return `${API}${path}${query ? `?${query}` : ''}`
		if (!download && (thumbnail || isPicture(entry))) {
			const answer = await fetch(API + path, { headers: { requesttoken: OC.requestToken, 'X-Harvester-Library': library.token } })
			if (!answer.ok) throw new Error(answer.statusText)
			const address = URL.createObjectURL(await answer.blob())
			library.blobs.push(address)
			return address
		}
		const { ticket } = await libraryApi('POST', `/library/files/${entry.id}/ticket`)
		return `${API}${path}?ticket=${encodeURIComponent(ticket)}${query ? `&${query}` : ''}`
	}

	async function libraryDownload(entry) {
		const link = el('a', { href: await libraryAddress(entry, { download: true }), download: entry.name })
		document.body.append(link)
		link.click()
		link.remove()
	}

	// A text asked for in a dialog (a name, a folder), as ask() asks a question, with suggestions
	// (the library's folders) if any; resolves the text, or null for Cancel.
	function askText(question, value, label, suggestions = []) {
		return new Promise((resolve) => {
			const list = el('datalist', { id: `harvester-suggest-${Date.now()}` }, ...suggestions.map((option) => el('option', { value: option })))
			const input = el('input', { type: 'text', value, ...(suggestions.length ? { list: list.id } : {}) })
			const yes = el('button', { type: 'submit', class: 'primary', text: label })
			const no = el('button', { type: 'button', text: t('Cancel') })
			const form = el('form', { method: 'dialog' }, field(question, input), list, el('div', { class: 'harvester-dialog-buttons' }, no, yes))
			const dialog = el('dialog', { class: 'harvester-dialog', 'aria-label': question }, form)
			const opener = document.activeElement
			const end = (answer) => {
				dialog.close()
				dialog.remove()
				if (opener && opener.isConnected) opener.focus()
				resolve(answer)
			}
			form.addEventListener('submit', (event) => { event.preventDefault(); end(input.value.trim() || null) })
			no.addEventListener('click', () => end(null))
			dialog.addEventListener('cancel', (event) => { event.preventDefault(); end(null) })
			;(document.getElementById('harvester') || document.body).append(dialog)
			dialog.showModal()
			input.select()
		})
	}

	// For admins: the way to Harvester's settings (Administration settings > Additional settings,
	// its form's element harvester_admin: settings.ADMIN_FORM). Nobody else sees it.
	function adminSettings() {
		if (!(window.OC && typeof OC.isUserAdmin === 'function' && OC.isUserAdmin())) return ''
		return el('a', {
			class: 'button',
			href: `${OC.generateUrl('/settings/admin/additional')}#harvester_admin`,
			text: t('Settings'),
			title: t('Harvester’s settings for everyone (admins): jobs and browsers at once, the proxy, the library’s limits, DNS servers, Immich'),
		})
	}

	// The library's heading, with Back and (unlocked) Lock now.
	function libraryHeading(root, unlocked) {
		const back = el('button', { type: 'button', text: t('Back to the jobs'), onclick: () => show(root) })
		const lock = el('button', {
			type: 'button',
			text: t('Lock now'),
			onclick: async () => {
				await libraryApi('POST', '/library/lock').catch(() => null)
				library.token = ''
				library.cookie = false
				await renderLibrary(root)
			},
		})
		return el('div', { class: 'harvester-header' },
			el('div', {}, el('h2', { text: t('Library') }),
				el('p', { class: 'harvester-muted', text: t('Your hidden, encrypted space: only you see it, here, not in Files, Photos or the search. Jobs save into it, and you upload or move files into it.') })),
			el('div', { class: 'harvester-header-buttons' }, unlocked ? lock : '', back))
	}

	// How the library is shown, kept in this browser: sorted by name, date or size (folders first),
	// as a grid of tiles or a list.
	const LIBRARY_VIEW = 'harvester-library-view'
	function libraryView() {
		let kept = {}
		try { kept = JSON.parse(localStorage.getItem(LIBRARY_VIEW) || '{}') || {} } catch (e) { /* not kept */ }
		return {
			sort: ['name', 'at', 'size'].includes(kept.sort) ? kept.sort : 'name',
			desc: Boolean(kept.desc),
			layout: kept.layout === 'list' ? 'list' : 'grid',
		}
	}
	function keepLibraryView(view) {
		try { localStorage.setItem(LIBRARY_VIEW, JSON.stringify(view)) } catch (e) { /* not kept */ }
	}
	const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
	function sortedEntries(entries, view) {
		const order = view.desc ? -1 : 1
		const key = {
			name: (a, b) => byName.compare(a.name, b.name),
			at: (a, b) => a.at - b.at || byName.compare(a.name, b.name),
			size: (a, b) => a.size - b.size || byName.compare(a.name, b.name),
		}[view.sort]
		return [...entries].sort((a, b) => (a.dir === b.dir ? order * key(a, b) : a.dir ? -1 : 1))
	}
	const dateText = (at) => new Date(at * 1000).toLocaleString()
	// Library entries dragged onto a folder (their IDs), told apart from files from the computer.
	const DRAGGED = 'application/x-harvester-library'

	// The library: set up (the first time), unlocked (the password, or the recovery key), then by
	// folder (or a label's files, what a search finds, or the newest files: Recent), sorted and
	// shown as tiles or a list. Files are chosen (a box each; Shift chooses a range) for Download
	// (one ZIP file), Move, Move to Files, Labels and Delete; dragged onto a folder or a part of
	// the path to move them; opened in a viewer that goes to the next and the one before; their
	// details show the job that saved them and where they came from, with their labels.
	async function renderLibrary(root, folder = '/', label = '', query = '', recent = false) {
		for (const address of library.blobs.splice(0)) URL.revokeObjectURL(address)
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		let state
		let moves = []
		try {
			;[state, moves] = await Promise.all([libraryApi('GET', '/library/state'), api('GET', '/library/moves')])
		} catch (e) {
			root.replaceChildren(libraryHeading(root, false), el('p', { class: 'harvester-error', role: 'alert', text: e.message }))
			return
		}
		library.cookie = state.cookie
		if (!state.setup) return renderLibrarySetup(root, state, moves)
		if (!state.unlocked) return renderLibraryUnlock(root, state, () => renderLibrary(root, folder, label, query, recent))
		let listed = { entries: [], labels: [], folders: [] }
		try {
			listed = await libraryApi('GET', `/library?folder=${encodeURIComponent(folder)}&label=${encodeURIComponent(label)}&q=${encodeURIComponent(query)}${recent ? '&recent=1' : ''}`)
		} catch (e) {
			error.textContent = e.message
		}
		const again = () => renderLibrary(root, folder, label, query, recent)
		const go = (path) => renderLibrary(root, path)
		const view = libraryView()
		const found = Boolean(label || query || recent)
		const status = el('p', { class: 'harvester-muted', role: 'status' })
		// What is done to entries: each asked of the server, then the library shown again.
		const acting = async (work) => {
			error.textContent = ''
			try {
				await work()
				await again()
			} catch (e) {
				error.textContent = e.message
			}
		}
		const batch = (ids, body) => acting(async () => {
			const answer = await libraryApi('POST', '/library/batch', { ids, ...body })
			if (answer.failed.length) {
				throw new Error(n('%n was not done:', '%n were not done:', answer.failed.length) + ' '
					+ answer.failed.map((failed) => `${failed.name || failed.id} (${failed.error})`).join(', '))
			}
		})
		const remove = async (entries) => {
			const one = entries[0]
			const question = entries.length > 1
				? n('Delete %n item? Folders go with everything in them.', 'Delete %n items? Folders go with everything in them.', entries.length)
				: one.dir ? t('Delete the folder {name} with everything in it?', { name: one.name }) : t('Delete {name}?', { name: one.name })
			if (await ask(question, t('Delete'), true)) await batch(entries.map((entry) => entry.id), { action: 'delete' })
		}
		const rename = async (entry) => {
			const name = await askText(t('New name'), entry.name, t('Rename'))
			if (name && name !== entry.name) await acting(() => libraryApi('PUT', `/library/files/${entry.id}`, { name }))
		}
		const relocate = async (entries) => {
			const target = await askText(t('Move to the folder (/ is the library’s top)'), recent ? '/' : folder, t('Move'), ['/', ...listed.folders])
			if (target) await batch(entries.map((entry) => entry.id), { action: 'move', folder: target })
		}
		const toFiles = async (entries) => {
			const target = await askText(t('Move into this folder of your Files (made if need be)'), '/From the library', t('Move to Files'))
			if (target) await acting(() => libraryApi('POST', '/library/to-files', { ids: entries.map((entry) => entry.id), folder: target }))
		}
		const relabel = async (entries) => {
			const change = await askLabels(entries, listed.labels)
			if (change) await batch(entries.map((entry) => entry.id), { action: 'label', ...change })
		}
		const download = (entries) => {
			error.textContent = ''
			const work = entries.length === 1 && !entries[0].dir ? libraryDownload(entries[0]) : libraryZip(entries)
			work.catch((e) => { error.textContent = e.message })
		}
		const details = (entry) => libraryDetails(entry, { download, rename, relocate, toFiles, remove, relabel, go, open: (file) => open(file) })
		const newFolder = async () => {
			const name = await askText(t('New folder'), '', t('Make'))
			if (name) await acting(() => libraryApi('POST', '/library/folders', { path: `${folder.replace(/\/$/, '')}/${name}` }))
		}
		const upload = async (files) => {
			error.textContent = ''
			for (const [index, file] of [...files].entries()) {
				try {
					await libraryUpload(file, recent ? '/' : folder, (sent) => {
						status.textContent = t('Uploading {name} ({done} of {count}): {percent} %', { name: file.name, done: index + 1, count: files.length, percent: Math.floor(100 * sent / (file.size || 1)) })
					})
				} catch (e) {
					error.textContent = t('{name} was not uploaded: {error}', { name: file.name, error: e.message })
					break
				}
			}
			status.textContent = ''
			await again()
		}
		const picker = el('input', { type: 'file', multiple: '', hidden: '', onchange: () => upload(picker.files) })

		// Dragging entries onto a folder (a tile, a row, a part of the path) moves them there.
		const dropTarget = (node, path) => {
			node.addEventListener('dragover', (event) => {
				if (!event.dataTransfer.types.includes(DRAGGED)) return
				event.preventDefault()
				event.stopPropagation()
				event.dataTransfer.dropEffect = 'move'
				node.classList.add('harvester-drop-target')
			})
			node.addEventListener('dragleave', () => node.classList.remove('harvester-drop-target'))
			node.addEventListener('drop', (event) => {
				node.classList.remove('harvester-drop-target')
				if (!event.dataTransfer.types.includes(DRAGGED)) return
				event.preventDefault()
				event.stopPropagation()
				// Not the folder onto itself; one into its own folders the server refuses, saying so.
				const moving = JSON.parse(event.dataTransfer.getData(DRAGGED) || '[]')
					.filter((id) => (listed.entries.find((entry) => entry.id === id) || {}).path !== path)
				if (moving.length) batch(moving, { action: 'move', folder: path })
			})
		}

		const parts = folder.split('/').filter(Boolean)
		const crumbs = el('nav', { class: 'harvester-crumbs', 'aria-label': t('Folder') },
			el('button', { type: 'button', class: 'tertiary', text: t('Library'), onclick: () => go('/') }),
			...(recent
				? [el('span', { class: 'harvester-muted', text: `/ ${t('Recent')}` })]
				: parts.map((part, index) => el('button', { type: 'button', class: 'tertiary', text: `/ ${part}`, onclick: () => go(`/${parts.slice(0, index + 1).join('/')}`) }))))
		const crumbButtons = [...crumbs.querySelectorAll('button')]
		crumbButtons.forEach((button, index) => dropTarget(button, index === 0 ? '/' : `/${parts.slice(0, index).join('/')}`))
		const filter = el('select', { onchange: () => renderLibrary(root, folder, filter.value, query) },
			el('option', { value: '', text: t('All files') }),
			...listed.labels.map((name) => el('option', { value: name, text: name })))
		filter.value = label
		const search = el('input', { type: 'search', value: query, placeholder: t('Names and labels') })
		const searchForm = el('form', { class: 'harvester-library-search', role: 'search', onsubmit: (event) => { event.preventDefault(); renderLibrary(root, folder, label, search.value.trim()) } },
			field(t('Search in this folder'), search))
		const sort = el('select', {
			'aria-label': t('Sort by'),
			onchange: () => { Object.assign(view, JSON.parse(sort.value)); keepLibraryView(view); drawEntries() },
		},
		el('option', { value: '{"sort":"name","desc":false}', text: t('Name, A to Z') }),
		el('option', { value: '{"sort":"name","desc":true}', text: t('Name, Z to A') }),
		el('option', { value: '{"sort":"at","desc":true}', text: t('Newest first') }),
		el('option', { value: '{"sort":"at","desc":false}', text: t('Oldest first') }),
		el('option', { value: '{"sort":"size","desc":true}', text: t('Largest first') }),
		el('option', { value: '{"sort":"size","desc":false}', text: t('Smallest first') }))
		sort.value = JSON.stringify({ sort: view.sort, desc: view.desc })
		const layoutButton = (layout, text) => el('button', {
			type: 'button',
			class: 'tertiary',
			'aria-pressed': String(view.layout === layout),
			text,
			onclick: (event) => {
				view.layout = layout
				keepLibraryView(view)
				for (const button of event.target.parentNode.children) button.setAttribute('aria-pressed', String(button === event.target))
				drawEntries()
			},
		})
		const layouts = el('div', { class: 'harvester-segmented', role: 'group', 'aria-label': t('Show as') }, layoutButton('grid', t('Grid')), layoutButton('list', t('List')))

		// The entries chosen (their IDs), and the bar of what can be done with them.
		const chosen = new Set()
		let anchor = -1
		let ordered = []
		const chosenEntries = () => ordered.filter((entry) => chosen.has(entry.id))
		const allBox = el('input', { type: 'checkbox', 'aria-label': t('Choose all') })
		allBox.addEventListener('change', () => {
			for (const entry of ordered) allBox.checked ? chosen.add(entry.id) : chosen.delete(entry.id)
			syncChosen()
		})
		const countText = el('span', { class: 'harvester-chosen-count', role: 'status' })
		const bar = el('div', { class: 'harvester-chosen-bar' })
		const syncChosen = () => {
			const entries = chosenEntries()
			allBox.checked = Boolean(ordered.length) && entries.length === ordered.length
			allBox.indeterminate = Boolean(entries.length) && entries.length < ordered.length
			countText.textContent = entries.length ? n('%n chosen', '%n chosen', entries.length) : t('Choose files to act on several at once')
			for (const box of entriesBox.querySelectorAll('[data-entry]')) {
				const on = chosen.has(Number(box.dataset.entry))
				box.classList.toggle('harvester-chosen', on)
				const check = box.querySelector('input[type=checkbox]')
				if (check) check.checked = on
			}
			const one = entries.length === 1 ? entries[0] : null
			bar.replaceChildren(...(entries.length ? [
				el('button', { type: 'button', text: entries.length === 1 && !one.dir ? t('Download') : t('Download as ZIP'), onclick: () => download(entries) }),
				el('button', { type: 'button', text: t('Move'), onclick: () => relocate(entries) }),
				el('button', { type: 'button', text: t('Move to Files'), onclick: () => toFiles(entries) }),
				el('button', { type: 'button', text: t('Labels'), onclick: () => relabel(entries) }),
				one ? el('button', { type: 'button', text: t('Rename'), onclick: () => rename(one) }) : '',
				one ? el('button', { type: 'button', text: t('Details'), onclick: () => details(one) }) : '',
				el('button', { type: 'button', class: 'error', text: t('Delete'), onclick: () => remove(entries) }),
				el('button', { type: 'button', class: 'tertiary', text: t('Clear'), onclick: () => { chosen.clear(); syncChosen() } }),
			] : []))
		}
		// A box clicked: the entry chosen or not; with Shift, every entry from the last one clicked.
		const choose = (entry, index, event) => {
			const on = event.target.checked
			if (event.shiftKey && anchor >= 0) {
				const [from, to] = [Math.min(anchor, index), Math.max(anchor, index)]
				for (const other of ordered.slice(from, to + 1)) on ? chosen.add(other.id) : chosen.delete(other.id)
			} else {
				on ? chosen.add(entry.id) : chosen.delete(entry.id)
			}
			anchor = index
			syncChosen()
		}

		const files = () => ordered.filter((entry) => !entry.dir)
		const open = (entry) => (entry.dir ? go(entry.path) : libraryViewer(files(), files().indexOf(entry), { download, remove, details }))
		const thumbnail = (entry, small) => {
			const icon = el('span', { class: small ? 'harvester-row-icon' : 'harvester-thumb-icon', 'aria-hidden': 'true', text: kindIcon(entry) })
			if (!entry.thumb) return icon
			const image = el('img', { alt: '', loading: 'lazy', class: small ? 'harvester-row-thumb' : '' })
			libraryAddress(entry, { thumbnail: true }).then((address) => { image.src = address }).catch(() => image.replaceWith(icon))
			return image
		}
		const shownName = (entry) => (found ? entry.path : entry.dir ? `${entry.name}/` : entry.name)
		const draggable = (node, entry) => {
			node.setAttribute('draggable', 'true')
			node.addEventListener('dragstart', (event) => {
				const ids = chosen.has(entry.id) ? [...chosen] : [entry.id]
				event.dataTransfer.setData(DRAGGED, JSON.stringify(ids))
				event.dataTransfer.effectAllowed = 'move'
			})
			if (entry.dir) dropTarget(node, entry.path)
		}
		const entriesBox = el('div', { class: 'harvester-library-entries' })
		const drawEntries = () => {
			ordered = recent ? listed.entries : sortedEntries(listed.entries, view)
			anchor = -1
			const box = (entry, index) => el('input', {
				type: 'checkbox',
				'aria-label': t('Choose {name}', { name: entry.name }),
				onclick: (event) => choose(entry, index, event),
			})
			if (view.layout === 'grid') {
				entriesBox.replaceChildren(ordered.length ? el('ul', { class: 'harvester-gallery' }, ...ordered.map((entry, index) => {
					const tile = el('li', { class: 'harvester-tile', 'data-entry': String(entry.id) },
						box(entry, index),
						el('button', { type: 'button', class: 'harvester-thumb', title: entry.path, onclick: () => open(entry) },
							thumbnail(entry, false),
							el('span', { class: 'harvester-thumb-name', text: shownName(entry) })))
					draggable(tile, entry)
					return tile
				})) : '')
			} else {
				entriesBox.replaceChildren(ordered.length ? el('ul', { class: 'harvester-file-list harvester-library-list' }, ...ordered.map((entry, index) => {
					const row = el('li', { 'data-entry': String(entry.id) },
						box(entry, index),
						thumbnail(entry, true),
						el('button', { type: 'button', class: 'tertiary harvester-row-name', title: entry.path, text: shownName(entry), onclick: () => open(entry) }),
						...entry.labels.map((name) => el('span', { class: 'harvester-chip', text: name })),
						el('small', { class: 'harvester-muted harvester-row-size', text: entry.dir ? '' : sizeText(entry.size) }),
						el('small', { class: 'harvester-muted harvester-row-date', text: dateText(entry.at) }),
						el('button', { type: 'button', class: 'tertiary', text: t('Details'), onclick: () => details(entry) }))
					draggable(row, entry)
					return row
				})) : '')
			}
			syncChosen()
		}

		const usage = state.limit
			? t('{used} of {limit} used', { used: sizeText(state.usage), limit: sizeText(state.limit) })
			: t('{used} used', { used: sizeText(state.usage) })
		const page = el('div', { class: 'harvester-library' },
			libraryHeading(root, true),
			el('p', { class: 'harvester-muted', text: usage }),
			await libraryMoves(root, moves, again),
			el('div', { class: 'harvester-library-tools' },
				searchForm,
				listed.labels.length ? field(t('Label'), filter) : '',
				el('button', { type: 'button', 'aria-pressed': String(recent), text: t('Recent'), title: t('The newest files of the whole library'), onclick: () => (recent ? go('/') : renderLibrary(root, '/', '', '', true)) }),
				el('button', { type: 'button', text: t('New folder'), onclick: newFolder }),
				el('button', { type: 'button', class: 'primary', text: t('Upload'), onclick: () => picker.click() }),
				picker),
			crumbs,
			el('div', { class: 'harvester-library-bar' },
				el('label', { class: 'harvester-check' }, allBox, countText),
				bar,
				el('span', { class: 'harvester-library-view' }, recent ? '' : sort, layouts)),
			error, status,
			entriesBox,
			listed.entries.length ? '' : el('p', { class: 'harvester-muted', text: found ? t('Nothing found here.') : t('Nothing here yet: upload files, drop them here, move them here from Files, or let a job save here.') }),
			libraryLock(root, state))
		drawEntries()
		// Files from the computer dropped anywhere on the library go into the folder shown.
		const fromComputer = (event) => event.dataTransfer && event.dataTransfer.types.includes('Files')
		page.addEventListener('dragover', (event) => {
			if (!fromComputer(event)) return
			event.preventDefault()
			page.classList.add('harvester-dropping')
		})
		page.addEventListener('dragleave', () => page.classList.remove('harvester-dropping'))
		page.addEventListener('drop', (event) => {
			page.classList.remove('harvester-dropping')
			if (!fromComputer(event)) return
			event.preventDefault()
			if (event.dataTransfer.files.length) upload(event.dataTransfer.files)
		})
		root.replaceChildren(page)
	}

	// Files and folders as one ZIP file, made as it downloads (its ticket opens it once).
	async function libraryZip(entries) {
		const { ticket, name } = await libraryApi('POST', '/library/zip', { ids: entries.map((entry) => entry.id) })
		const link = el('a', { href: `${API}/library/zip?ticket=${encodeURIComponent(ticket)}`, download: name })
		document.body.append(link)
		link.click()
		link.remove()
	}

	// A modal dialog of the library (details, labels): its title, content and buttons; end()
	// closes it and gives the focus back.
	function libraryDialog(heading, className = '') {
		const title = el('h3', { id: `harvester-dialog-${Date.now()}`, text: heading })
		const content = el('div', { class: 'harvester-dialog-content' })
		const buttons = el('div', { class: 'harvester-dialog-buttons' })
		const dialog = el('dialog', { class: `harvester-dialog ${className}`, 'aria-labelledby': title.id }, title, content, buttons)
		const opener = document.activeElement
		const end = () => {
			dialog.close()
			dialog.remove()
			if (opener && opener.isConnected) opener.focus()
		}
		dialog.addEventListener('cancel', (event) => { event.preventDefault(); end() })
		;(document.getElementById('harvester') || document.body).append(dialog)
		dialog.showModal()
		return { dialog, title, content, buttons, end }
	}

	// The labels of the entries chosen: labels to give them (several, by commas; the labels known
	// offered) and those they have to take off. Resolves { add, remove }, or null for Cancel.
	function askLabels(entries, known) {
		return new Promise((resolve) => {
			const { content, buttons, end } = libraryDialog(n('Labels of %n item', 'Labels of %n items', entries.length))
			const list = el('datalist', { id: `harvester-labels-${Date.now()}` }, ...known.map((name) => el('option', { value: name })))
			const input = el('input', { type: 'text', list: list.id, placeholder: t('trip, sea') })
			const present = [...new Set(entries.flatMap((entry) => entry.labels))].sort(byName.compare)
			const removing = new Set()
			const chips = present.map((name) => el('button', {
				type: 'button',
				class: 'harvester-chip harvester-chip-remove',
				'aria-pressed': 'false',
				text: `${name} ✕`,
				title: t('Take {label} off', { label: name }),
				onclick: (event) => {
					removing.has(name) ? removing.delete(name) : removing.add(name)
					event.target.setAttribute('aria-pressed', String(removing.has(name)))
				},
			}))
			const done = (answer) => { end(); resolve(answer) }
			content.append(field(t('Give the labels'), input, t('Several by commas.')), list,
				present.length ? el('div', {}, el('p', { text: t('Take labels off (click to mark):') }), el('p', {}, ...chips)) : '')
			buttons.append(
				el('button', { type: 'button', text: t('Cancel'), onclick: () => done(null) }),
				el('button', {
					type: 'button',
					class: 'primary',
					text: t('Save'),
					onclick: () => done({ add: input.value.split(',').map((name) => name.trim()).filter(Boolean), remove: [...removing] }),
				}))
			input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); buttons.lastChild.click() } })
			input.focus()
		})
	}

	// An entry's details: where it is, its kind, size and time, the job that saved it and where the
	// file came from (its link opens in a new tab), its labels; and what can be done with it.
	async function libraryDetails(entry, act) {
		const { content, buttons, end } = libraryDialog(entry.name, 'harvester-details')
		const row = (name, ...value) => [el('dt', { text: name }), el('dd', {}, ...value)]
		const list = el('dl', { class: 'harvester-details-list' })
		content.append(list)
		const fill = (data) => {
			const source = data.source
			const link = source && /^https?:\/\//i.test(source.key)
				? el('a', { href: source.key, target: '_blank', rel: 'noopener noreferrer', text: source.key })
				: source ? el('code', { text: source.key }) : ''
			const values = source ? Object.entries(source.values || {}).filter(([, value]) => value !== '' && value !== null) : []
			const folder = data.path.replace(/\/[^/]*$/, '') || '/'
			list.replaceChildren(
				...row(t('Folder'), el('button', { type: 'button', class: 'tertiary', text: folder, onclick: () => { end(); act.go(folder) } })),
				...(data.dir ? [] : row(t('Kind'), data.type)),
				...(data.dir ? [] : row(t('Size'), sizeText(data.size))),
				...row(data.job_name ? t('Saved') : t('Added'), dateText(data.at)),
				...row(t('By'), data.job_name ? t('the job “{name}”', { name: data.job_name }) : data.job ? t('a job deleted since') : t('you (an upload or a move from Files)')),
				...(source ? row(t('From'), link) : []),
				...(values.length ? row(t('Values'), el('span', {}, ...values.map(([key, value]) => el('span', { class: 'harvester-chip', text: `${key}: ${Array.isArray(value) ? value.join(', ') : value}` })))) : []),
				...row(t('Labels'), data.labels.length ? el('span', {}, ...data.labels.map((name) => el('span', { class: 'harvester-chip', text: name }))) : t('none')))
		}
		fill(entry)
		const then = (work) => () => { end(); work([entry]) }
		buttons.append(
			entry.dir ? '' : el('button', { type: 'button', text: t('Open'), onclick: () => { end(); act.open(entry) } }),
			el('button', { type: 'button', text: entry.dir ? t('Download as ZIP') : t('Download'), onclick: () => act.download([entry]) }),
			el('button', { type: 'button', text: t('Rename'), onclick: () => { end(); act.rename(entry) } }),
			el('button', { type: 'button', text: t('Move'), onclick: then(act.relocate) }),
			el('button', { type: 'button', text: t('Move to Files'), onclick: then(act.toFiles) }),
			el('button', { type: 'button', text: t('Labels'), onclick: then(act.relabel) }),
			el('button', { type: 'button', class: 'error', text: t('Delete'), onclick: then(act.remove) }),
			el('button', { type: 'button', class: 'primary', text: t('Close'), onclick: end }))
		buttons.lastChild.focus()
		try {
			fill(await libraryApi('GET', `/library/files/${entry.id}/details`))
		} catch (e) {
			content.append(el('p', { class: 'harvester-error', role: 'alert', text: e.message }))
		}
	}

	// A file from the computer into the library: announced, then sent in pieces, each encrypted
	// on the server as it comes (the library may be locked: writing needs no password).
	async function libraryUpload(file, folder, progress) {
		const { upload } = await api('POST', '/library/uploads', { folder, name: file.name, size: file.size })
		for (let offset = 0; offset < file.size; offset += UPLOAD_PIECE) {
			const answer = await fetch(`${API}/library/uploads/${encodeURIComponent(upload)}?offset=${offset}`, {
				method: 'PUT',
				headers: { requesttoken: OC.requestToken, 'Content-Type': 'application/octet-stream' },
				body: file.slice(offset, offset + UPLOAD_PIECE),
			})
			if (!answer.ok) {
				const data = await answer.json().catch(() => ({}))
				throw new Error(said(data.detail) || answer.statusText)
			}
			progress(Math.min(file.size, offset + UPLOAD_PIECE))
		}
		return api('POST', `/library/uploads/${encodeURIComponent(upload)}/done`)
	}

	// The first time: what the library is, a password (twice), then the recovery key shown once,
	// which the person types back before the library is made.
	function renderLibrarySetup(root, state, moves) {
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const password = el('input', { type: 'password', autocomplete: 'new-password', minlength: '8', required: '' })
		const repeat = el('input', { type: 'password', autocomplete: 'new-password', required: '' })
		const minutes = el('input', { type: 'number', min: '1', max: '1440', value: String(state.minutes) })
		const waiting = moves.some((move) => !move.started)
		const first = el('form', {
			class: 'harvester-form harvester-library-setup',
			onsubmit: async (event) => {
				event.preventDefault()
				error.textContent = ''
				if (password.value !== repeat.value) {
					error.textContent = t('The passwords differ.')
					return
				}
				try {
					const { recovery } = await api('POST', '/library/setup/start')
					root.replaceChildren(libraryHeading(root, false), recoveryStep(recovery))
				} catch (e) {
					error.textContent = e.message
				}
			},
		},
		el('p', { text: t('Set up your library: everything in it is encrypted on the server (contents, names, folders, labels, thumbnails) with a key that only your password opens. Files are written into it while it is locked; to see them, you unlock it.') }),
		waiting ? el('p', { class: 'harvester-notice', text: t('The files you chose in Files wait for your library: set it up, then move them.') }) : '',
		field(t('Library password'), password, t('8 characters at least. Not your Nextcloud password: the server’s admin cannot reset it.')),
		field(t('The password again'), repeat),
		field(t('Minutes unlocked without use'), minutes),
		error,
		el('button', { class: 'primary', type: 'submit', text: t('Next: your recovery key') }))
		const recoveryStep = (recovery) => {
			const typed = el('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', required: '' })
			const saved = el('input', { type: 'checkbox', required: '' })
			const stepError = el('p', { class: 'harvester-error', role: 'alert' })
			const keyFile = URL.createObjectURL(new Blob([`${t('Harvester library recovery key')}\n${recovery}\n`], { type: 'text/plain' }))
			return el('form', {
				class: 'harvester-form harvester-library-setup',
				onsubmit: async (event) => {
					event.preventDefault()
					stepError.textContent = ''
					try {
						const answer = await libraryApi('POST', '/library/setup', { password: password.value, recovery: typed.value, minutes: Number(minutes.value) })
						library.token = answer.token
						URL.revokeObjectURL(keyFile)
						await renderLibrary(root)
					} catch (e) {
						stepError.textContent = e.message
					}
				},
			},
			el('p', { text: t('Your recovery key opens the library when you forget the password. It is shown only now: write it down or save it somewhere safe, outside this Nextcloud. Without the password and the recovery key, nobody can open your files, the admin neither.') }),
			el('p', {}, el('code', { class: 'harvester-recovery-key', text: recovery })),
			el('p', { class: 'harvester-header-buttons' },
				el('button', { type: 'button', text: t('Copy'), onclick: () => navigator.clipboard && navigator.clipboard.writeText(recovery) }),
				el('a', { class: 'button', href: keyFile, download: 'harvester-recovery-key.txt', text: t('Save as a file') })),
			el('label', { class: 'harvester-check' }, saved, t('I saved my recovery key.')),
			field(t('Type the recovery key again'), typed),
			stepError,
			el('button', { class: 'primary', type: 'submit', text: t('Set up the library') }))
		}
		root.replaceChildren(libraryHeading(root, false), first)
		password.focus()
	}

	// Locked: the password, or (forgotten) the recovery key and a new password.
	function renderLibraryUnlock(root, state, then) {
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const password = el('input', { type: 'password', autocomplete: 'current-password', required: '' })
		const unlock = el('form', {
			class: 'harvester-form harvester-unlock',
			onsubmit: async (event) => {
				event.preventDefault()
				error.textContent = ''
				try {
					library.token = (await libraryApi('POST', '/library/unlock', { password: password.value })).token
					await then()
				} catch (e) {
					error.textContent = e.message
					password.select()
				}
			},
		}, field(t('Library password'), password, t('The library locks again after {minutes} minutes without use.', { minutes: state.minutes })),
		error, el('button', { class: 'primary', type: 'submit', text: t('Unlock') }))
		const recovery = el('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', required: '' })
		const fresh = el('input', { type: 'password', autocomplete: 'new-password', minlength: '8', required: '' })
		const recoverError = el('p', { class: 'harvester-error', role: 'alert' })
		const recover = el('details', { class: 'harvester-group' },
			el('summary', {}, el('span', { text: t('Forgot the password?') })),
			el('form', {
				class: 'harvester-form',
				onsubmit: async (event) => {
					event.preventDefault()
					recoverError.textContent = ''
					try {
						library.token = (await libraryApi('POST', '/library/recover', { recovery: recovery.value, password: fresh.value })).token
						await then()
					} catch (e) {
						recoverError.textContent = e.message
					}
				},
			},
			field(t('Recovery key'), recovery, t('The key shown when you set the library up.')),
			field(t('New password'), fresh, t('8 characters at least.')),
			recoverError,
			el('button', { class: 'primary', type: 'submit', text: t('Unlock and set the password') })))
		const lost = el('details', { class: 'harvester-group' },
			el('summary', {}, el('span', { text: t('Lost the recovery key too?') })),
			el('p', { text: t('Without the password and the recovery key nobody can open the files in the library. You can delete them and set the library up anew.') }),
			el('button', { type: 'button', class: 'error', text: t('Reset the library…'), onclick: () => libraryReset(root) }))
		root.replaceChildren(libraryHeading(root, false), unlock, recover, lost)
		password.focus()
	}

	// The library's files in a dialog, one at a time: a picture, a video or sound (streamed, with
	// seeking), a PDF or plain text; anything else to download. ‹ and › (the arrow keys, a swipe)
	// go to the one before and the next of the folder's files as sorted.
	function libraryViewer(files, start, act) {
		let index = start
		const title = el('h3', { id: 'harvester-viewer-title' })
		const where = el('span', { class: 'harvester-muted', role: 'status' })
		const meta = el('p', { class: 'harvester-muted' })
		const content = el('div', { class: 'harvester-viewer-content' })
		const before = el('button', { type: 'button', class: 'harvester-viewer-step', 'aria-label': t('The one before'), text: '‹', onclick: () => step(-1) })
		const next = el('button', { type: 'button', class: 'harvester-viewer-step', 'aria-label': t('The next'), text: '›', onclick: () => step(1) })
		const close = el('button', { type: 'button', class: 'primary', text: t('Close') })
		const dialog = el('dialog', { class: 'harvester-dialog harvester-viewer', 'aria-labelledby': title.id },
			el('div', { class: 'harvester-viewer-head' }, title, where),
			meta,
			el('div', { class: 'harvester-viewer-stage' }, before, content, next),
			el('div', { class: 'harvester-dialog-buttons' },
				el('button', { type: 'button', text: t('Details'), onclick: () => { end(); act.details(files[index]) } }),
				el('button', { type: 'button', text: t('Download'), onclick: () => act.download([files[index]]) }),
				el('button', { type: 'button', class: 'error', text: t('Delete'), onclick: () => { end(); act.remove([files[index]]) } }),
				close))
		const opener = document.activeElement
		const end = () => {
			dialog.close()
			dialog.remove()
			if (opener && opener.isConnected) opener.focus()
		}
		let shown = 0
		const show = async () => {
			const entry = files[index]
			const turn = ++shown
			title.textContent = entry.name
			where.textContent = files.length > 1 ? t('{index} of {count}', { index: index + 1, count: files.length }) : ''
			meta.replaceChildren(sizeText(entry.size), ' · ', dateText(entry.at), ...entry.labels.map((name) => el('span', { class: 'harvester-chip', text: ` ${name}` })))
			before.disabled = index === 0
			next.disabled = index === files.length - 1
			content.replaceChildren(el('p', { class: 'harvester-muted', text: t('Loading…') }))
			const viewable = isPicture(entry) || /^(video|audio)\//.test(entry.type) || ['application/pdf', 'text/plain'].includes(entry.type)
			if (!viewable) {
				content.replaceChildren(el('p', { class: 'harvester-muted', text: t('No preview of this kind of file: download it.') }))
				return
			}
			try {
				const address = await libraryAddress(entry)
				let node
				if (isPicture(entry)) node = el('img', { src: address, alt: entry.name })
				else if (entry.type.startsWith('video/')) node = el('video', { src: address, controls: '', preload: 'metadata' })
				else if (entry.type.startsWith('audio/')) node = el('audio', { src: address, controls: '', preload: 'metadata' })
				else if (entry.type === 'application/pdf') node = el('iframe', { src: address, title: entry.name })
				else node = el('pre', { class: 'harvester-text-file', text: await (await fetch(address, { headers: { requesttoken: OC.requestToken, 'X-Harvester-Library': library.token } })).text() })
				if (turn === shown) content.replaceChildren(node)
			} catch (e) {
				if (turn === shown) content.replaceChildren(el('p', { class: 'harvester-error', role: 'alert', text: e.message }))
			}
		}
		const step = (by) => {
			const to = Math.min(files.length - 1, Math.max(0, index + by))
			if (to === index) return
			index = to
			show()
		}
		close.addEventListener('click', end)
		dialog.addEventListener('cancel', (event) => { event.preventDefault(); end() })
		dialog.addEventListener('keydown', (event) => {
			if (event.target.closest('video, audio, input')) return
			if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1) }
			if (event.key === 'ArrowRight') { event.preventDefault(); step(1) }
		})
		// A swipe sideways on a phone: to the next (to the left) or the one before.
		let touched = null
		content.addEventListener('touchstart', (event) => { touched = event.touches.length === 1 ? [event.touches[0].clientX, event.touches[0].clientY] : null }, { passive: true })
		content.addEventListener('touchend', (event) => {
			if (!touched) return
			const dx = event.changedTouches[0].clientX - touched[0]
			const dy = event.changedTouches[0].clientY - touched[1]
			touched = null
			if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1)
		})
		;(document.getElementById('harvester') || document.body).append(dialog)
		dialog.showModal()
		close.focus()
		show()
	}

	// Moves from Files (the Files action Move to the private library): a proposed one, with the
	// library folder it goes into and Move; one under way with each file's state (asked again
	// every 2 seconds while the library is shown); an ended one with how it went. Moves to Files
	// (kind out) start at once, and show alike.
	async function libraryMoves(root, moves, again) {
		if (!moves.length) return ''
		const box = el('section', { class: 'harvester-group harvester-moves', 'aria-label': t('Moves') })
		const states = { waiting: t('waiting'), moving: t('moving'), moved: t('moved'), failed: t('failed') }
		for (const move of moves.slice(0, 3)) {
			if (!move.started) {
				const folderInput = el('input', { type: 'text', value: move.folder })
				const error = el('p', { class: 'harvester-error', role: 'alert' })
				box.append(el('form', {
					class: 'harvester-form',
					onsubmit: async (event) => {
						event.preventDefault()
						try {
							await api('POST', `/library/moves/${encodeURIComponent(move.id)}/start`, { folder: folderInput.value })
							await again()
						} catch (e) {
							error.textContent = e.message
						}
					},
				},
				el('h3', { text: n('Move %n item from Files', 'Move %n items from Files', move.selected.length) }),
				el('ul', {}, ...move.selected.slice(0, 20).map((item) => el('li', { text: `${item.directory ? `${item.directory.replace(/\/$/, '')}/` : ''}${item.name}${item.dir ? '/' : ''}` }))),
				el('p', { class: 'harvester-muted', text: t('Each file is encrypted into your library and checked; then it is deleted from Files, with its versions, and from the trash bin. A file that fails stays where it was.') }),
				field(t('Into the library folder'), folderInput),
				error,
				el('button', { class: 'primary', type: 'submit', text: t('Move') })))
				continue
			}
			const counts = { moved: 0, failed: 0 }
			for (const item of move.items) if (item.state in counts) counts[item.state] += 1
			const out = move.kind === 'out'
			const heading = out
				? (move.ended ? t('Moved to Files ({folder}): {moved} moved, {failed} failed', { ...counts, folder: move.folder }) : t('Moving to Files ({folder})…', { folder: move.folder }))
				: (move.ended ? t('Moved from Files: {moved} moved, {failed} failed', counts) : t('Moving from Files…'))
			box.append(el('div', {},
				el('h3', { text: heading }),
				move.problem ? el('p', { class: 'harvester-error', role: 'alert', text: said(move.problem) }) : '',
				move.trash ? el('p', { class: 'harvester-error', text: said(move.trash) }) : '',
				el('ul', { class: 'harvester-file-list' }, ...move.items.map((item) => el('li', {},
					el('code', { text: item.path }),
					el('span', { class: `harvester-chip harvester-move-${item.state}`, text: states[item.state] || item.state }),
					item.state === 'moved' ? el('small', { class: 'harvester-muted', text: `→ ${item.target}` }) : '',
					item.message ? el('small', { class: 'harvester-error', text: said(item.message) }) : '')))))
		}
		if (moves.some((move) => move.started && !move.ended)) {
			setTimeout(() => { if (box.isConnected) again() }, 2000)
		}
		return box
	}

	// Resetting the library, as before its setup (routes/library.py, reset): everything in it and
	// its keys deleted, once the person ticked that they understand; then the setup's page.
	function libraryReset(root) {
		const { content, buttons, end } = libraryDialog(t('Reset the library'))
		const understood = el('input', { type: 'checkbox' })
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const reset = el('button', { type: 'button', class: 'error', text: t('Delete everything and reset'), disabled: '' })
		understood.addEventListener('change', () => { reset.disabled = !understood.checked })
		reset.addEventListener('click', async () => {
			error.textContent = ''
			try {
				await libraryApi('POST', '/library/reset', { confirm: 'reset' })
				library.token = ''
				library.cookie = false
				end()
				await renderLibrary(root)
			} catch (e) {
				error.textContent = e.message
			}
		})
		content.append(
			el('p', { text: t('The library goes back to how it was before you set it up: every file, folder and label in it is deleted, for good, and its password and recovery key no longer open anything. Nobody can bring them back, the admin neither.') }),
			el('p', { class: 'harvester-muted', text: t('Jobs that save into the library wait until you set it up again; with Download deleted files again they then fetch their files anew.') }),
			el('label', { class: 'harvester-check' }, understood, t('I understand that everything in my library is deleted.')),
			error)
		buttons.append(el('button', { type: 'button', text: t('Cancel'), onclick: end }), reset)
		buttons.firstChild.focus()
	}

	// The library's password (folded): change it (the current one given) and the minutes it stays
	// unlocked without use; and resetting the library.
	function libraryLock(root, state) {
		const current = el('input', { type: 'password', autocomplete: 'current-password', required: '' })
		const password = el('input', { type: 'password', autocomplete: 'new-password', minlength: '8' })
		const minutes = el('input', { type: 'number', min: '1', max: '1440', value: String(state.minutes) })
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const save = async (event) => {
			event.preventDefault()
			error.textContent = ''
			try {
				library.token = (await libraryApi('PUT', '/library/password', { current: current.value, password: password.value, minutes: Number(minutes.value) })).token
				await renderLibrary(root)
			} catch (e) {
				error.textContent = e.message
			}
		}
		return el('details', { class: 'harvester-group harvester-library-lock' },
			el('summary', {}, el('span', { text: t('Library password') })),
			el('form', { class: 'harvester-form', onsubmit: save },
				el('p', { class: 'harvester-muted', text: t('Asked for in each browser, and again after the minutes below without use. Changing it signs out your other browsers. Your recovery key stays the same.') }),
				field(t('Current password'), current),
				field(t('New password (empty: the same)'), password, t('8 characters at least.')),
				field(t('Minutes unlocked without use'), minutes),
				error,
				el('button', { class: 'primary', type: 'submit', text: t('Save') })),
			el('p', { class: 'harvester-muted', text: t('Start over with an empty library and a new password:') }),
			el('button', { type: 'button', class: 'error', text: t('Reset the library…'), onclick: () => libraryReset(root) }))
	}

	// The person's Immich account (routes/immich.py): its server (the admin's unless they type
	// another) and their API key, tested as it is saved (its email shown); the key is never sent
	// back, the page learns only whether one is kept. Each job saving to Immich uses it.
	function immichAccount() {
		const url = el('input', { type: 'url', 'data-field': 'immich-url', placeholder: 'https://photos.example.org' })
		const key = el('input', { type: 'password', autocomplete: 'off', 'data-field': 'immich-key' })
		const state = el('p', { class: 'harvester-muted', role: 'status' })
		const error = el('p', { class: 'harvester-error', role: 'alert' })
		const forget = el('button', { type: 'button', text: t('Forget') })
		const test = el('button', { type: 'button', text: t('Test') })
		const signedIn = (me) => {
			state.textContent = t('Connected to Immich as {email}.', { email: me.email || me.name })
			error.textContent = ''
		}
		const failed = (e) => {
			error.textContent = e.message
		}
		const load = async () => {
			try {
				const account = await api('GET', '/immich')
				url.value = account.url
				if (account.preset) url.placeholder = account.preset
				state.textContent = account.key ? t('An API key is kept.') : t('No API key yet: jobs cannot save to Immich.')
				test.hidden = forget.hidden = !account.key
			} catch (e) {
				failed(e)
			}
		}
		const save = async (event) => {
			event.preventDefault()
			try {
				signedIn(await api('PUT', '/immich', { url: url.value.trim(), key: key.value }))
				key.value = ''
				test.hidden = forget.hidden = false
			} catch (e) {
				failed(e)
			}
		}
		test.addEventListener('click', async () => {
			try {
				signedIn(await api('POST', '/immich/test'))
			} catch (e) {
				failed(e)
			}
		})
		forget.addEventListener('click', async () => {
			try {
				await api('DELETE', '/immich')
				await load()
			} catch (e) {
				failed(e)
			}
		})
		const box = el('details', { class: 'harvester-group harvester-immich-account' },
			el('summary', {}, el('span', { text: t('Your Immich account') })),
			el('div', { class: 'harvester-form' },
				el('p', { class: 'harvester-muted', text: t('Yours, for every job that saves to Immich. Make an API key in Immich (Account settings, API keys) with the permissions user.read, asset.upload, asset.read, album.read, album.create, albumAsset.create, tag.read, tag.create, tag.asset, userPreference.read and userPreference.update.') }),
				field(t('Server'), url, t('Empty: the server your admin set, if any.')),
				field(t('API key'), key, t('Kept encrypted in Nextcloud, never shown again. Empty: the one kept.')),
				state,
				error,
				el('div', { class: 'harvester-immich-buttons' },
					el('button', { type: 'button', class: 'primary', text: t('Save and test'), onclick: save }), test, forget)))
		// Asked for once, when Immich is chosen.
		let loaded = false
		box.load = () => {
			if (!loaded) load()
			loaded = true
		}
		return box
	}

	// Save to and Tag as (destinations.py): where the job's files go, the fields each place needs
	// (the vault's folder, the folder inside it, its password once; Immich's album and the
	// person's account), and what it switches off of
	// the other options, with why (the source's save_rules). Fills inputs and fields (the form's
	// optionInputs and optionFields) with its options; folderHelp is the Folder field's help.
	// With job (editing one) and target (the Folder field): a change of where its files go offers to
	// download the files saved before again, into the new place (refetch, sent with Save).
	function saveSection(value, chosen, inputs, fields, folderHelp, job, target) {
		const options = chosen.options
		const current = (key) => (key in value.options ? value.options[key] : options[key].default)
		const place = el('select', { 'data-option': 'save_to' },
			el('option', { value: 'files', text: t('Your files') }),
			el('option', { value: 'library', text: t('Harvester’s private library') }),
			el('option', { value: 'inbox', text: t('A Cryptomator vault’s inbox') }),
			el('option', { value: 'vault', text: t('A Cryptomator vault (encrypted on the server)') }),
			el('option', { value: 'immich', text: t('Immich (photos and videos)') }))
		place.value = current('save_to') || 'files'
		const tagAs = el('select', { 'data-option': 'tag_as' },
			el('option', { value: 'nextcloud', text: t('Nextcloud tags') }),
			el('option', { value: 'immich', text: t('Immich’s tags') }),
			el('option', { value: 'labels', text: t('Harvester’s labels') }),
			el('option', { value: 'none', text: t('None') }))
		// The tags of a place's own: Nextcloud's in the files, Immich's in Immich.
		const ownTags = { files: 'nextcloud', immich: 'immich' }
		tagAs.value = 'tag_as' in value.options ? value.options.tag_as : (ownTags[place.value] || 'labels')
		const album = el('input', { value: current('immich_album'), placeholder: 'Harvester {year}', 'data-option': 'immich_album' })
		const vault = el('input', { value: current('vault'), placeholder: '/Vaults/Papers', 'data-option': 'vault' })
		const inside = el('input', { value: current('vault_target'), 'data-option': 'vault_target' })
		const verify = el('input', { type: 'checkbox', 'data-option': 'vault_verify' })
		verify.checked = Number(current('vault_verify')) === 1
		const locked = el('input', { type: 'checkbox', 'data-option': 'immich_locked' })
		locked.checked = Number(current('immich_locked')) === 1
		const password = el('input', { type: 'password', autocomplete: 'off', 'data-field': 'vault-password' })
		const keyState = el('p', { class: 'harvester-muted', role: 'status' })
		inputs.save_to = place
		inputs.tag_as = tagAs
		inputs.vault = vault
		inputs.vault_target = inside
		inputs.immich_album = album
		inputs.vault_verify = { get value() { return verify.checked ? 1 : 0 } }
		inputs.immich_locked = { get value() { return locked.checked ? 1 : 0 } }
		Object.assign(fields, { save_to: place, tag_as: tagAs, vault, vault_target: inside, vault_verify: verify, immich_album: album, immich_locked: locked })
		const tagHelp = el('small', { class: 'harvester-field-help' })
		const vaultBox = field(t('Vault'), vault, t('The vault’s folder in your files: the folder holding vault.cryptomator.'))
		const insideBox = field(t('Folder in the vault'), inside, t('Where the vault app puts the inbox’s files (/ is the vault’s top). Its name is stored unencrypted in the inbox’s marker.'))
		const verifyBox = el('label', { class: 'harvester-check' }, verify,
			el('span', {}, el('strong', { text: t('Read each file back') }), el('br'),
				el('small', { class: 'harvester-muted', text: t('Each file written into the vault is read back and compared before it counts as saved.') })))
		const warning = el('div', { class: 'harvester-vault-warning', role: 'alert' },
			el('p', { text: t('The server then holds this vault’s keys: whoever takes over the server can read the whole vault. Use a vault just for Harvester (or for jobs alike), not one with your other secrets.') }))
		const passwordBox = el('div', {},
			field(t('Vault password'), password, t('Typed once: the server unlocks the vault with it and keeps only the vault’s keys (encrypted in Nextcloud), never the password.')),
			keyState)
		const albumBox = field(t('Album'), album, t('The album the photos and videos go into, made if there is none of its name; the file’s values may make it, e.g. Magazines {year}. Empty: none.'))
		// Immich's locked folder: no album there (Immich takes locked photos out of them); Immich's
		// tags given before the lock, which no app may change after it.
		const lockedBox = el('label', { class: 'harvester-check' }, locked,
			el('span', {}, el('strong', { text: t('Into the locked folder') }), el('br'),
				el('small', { class: 'harvester-muted', text: t('Immich shows them only after your PIN. Immich lets no app read them there: no album for them, and Harvester tells them apart by their content. A photo Immich has already is moved there.') })))
		const account = immichAccount()
		const immichNote = el('p', { class: 'harvester-muted', text: t('Only photos and videos go to Immich; the job skips other files for good.') })
		const inboxNote = el('p', { class: 'harvester-muted', text: t('When you unlock the vault in Vaults for Cryptomator, it moves the inbox’s files into the vault and deletes the plain copies. Until then they are plain files on the server.') })
		const refetch = el('input', { type: 'checkbox', checked: '', 'data-field': 'refetch' })
		const refetchBox = el('label', { class: 'harvester-check', hidden: '' }, refetch,
			el('span', {}, el('strong', { text: t('Download the files saved before again, into the new place') }), el('br'),
				el('small', { class: 'harvester-muted', text: t('The job forgets that it fetched them: its next runs download them again as they find them (Files per run still holds). Off: they stay where they are and are not fetched again. Harvester moves no file itself.') })))
		// A folder as the server compares them: from the top, without a "/" at its end.
		const folderOf = (path) => `/${String(path || '').split('/').filter(Boolean).join('/')}`
		const reasons = {}
		const update = () => {
			const where = place.value
			const vaulted = where === 'inbox' || where === 'vault'
			vaultBox.hidden = !vaulted
			insideBox.hidden = where !== 'inbox'
			inboxNote.hidden = where !== 'inbox'
			verifyBox.hidden = where !== 'vault'
			warning.hidden = where !== 'vault'
			passwordBox.hidden = where !== 'vault'
			albumBox.hidden = account.hidden = immichNote.hidden = lockedBox.hidden = where !== 'immich'
			const inLocked = where === 'immich' && locked.checked
			album.disabled = inLocked
			const before = (job && job.options) || {}
			const vaultBefore = ['inbox', 'vault'].includes(before.save_to) ? folderOf(before.vault) : ''
			refetchBox.hidden = !job || ((before.save_to || 'files') === where
				&& (vaulted ? folderOf(vault.value) : '') === vaultBefore
				&& (!target || folderOf(target.value) === folderOf(job.target)))
			if (where === 'immich') account.load()
			folderHelp.textContent = {
				files: t('In your files, e.g. /Magazines/iX.'),
				library: t('A folder of your library, e.g. /Magazines.'),
				inbox: t('The inbox: a folder of its own in your files, beside the vault, e.g. /Vaults/Papers inbox.'),
				vault: t('A folder inside the vault, e.g. /Magazines (/ is its top).'),
				immich: t('Immich has no folders: the folder only tells the job’s files apart, e.g. /Photos.'),
			}[where]
			for (const [owner, tags] of Object.entries(ownTags)) {
				const option = tagAs.querySelector(`option[value="${tags}"]`)
				option.disabled = where !== owner
				option.hidden = where !== owner
			}
			if (tagAs.selectedOptions[0] && tagAs.selectedOptions[0].disabled) tagAs.value = ownTags[where] || 'labels'
			tagHelp.textContent = inLocked && tagAs.value === 'immich'
				? t('Each photo is tagged right after its upload and then locked at once: for that moment it is in your timeline, where a device syncing just then may see it. Immich lets no app change the tags of a locked photo later.')
				: tagAs.value === 'immich'
				? t('Immich’s tags are yours, in Immich; a/b is the tag b inside a.')
				: !ownTags[where]
					? t('No Nextcloud tags outside your files: labels (only in Harvester) or none.')
					: tagAs.value === 'nextcloud'
						? t('Nextcloud’s tags are everyone’s: other people see the tags’ names in their lists of tags (not your files).')
						: t('Labels are Harvester’s own: the job’s Files and the library show them; no other app sees them.')
			// What this place switches off, with why; the others as they were.
			const rules = (chosen.save_rules || {})[where] || {}
			for (const [key, node] of Object.entries(fields)) {
				if (['save_to', 'tag_as', 'vault', 'vault_target', 'vault_verify', 'immich_album', 'immich_locked'].includes(key) || !node || node.disabled === undefined) continue
				const off = key in rules
				node.disabled = off
				if (off && !reasons[key]) {
					reasons[key] = el('small', { class: 'harvester-off-reason', text: said(rules[key]) })
					;(node.closest('label') || node).after(reasons[key])
				} else if (!off && reasons[key]) {
					reasons[key].remove()
					delete reasons[key]
				}
			}
		}
		place.addEventListener('change', update)
		tagAs.addEventListener('change', update)
		locked.addEventListener('change', update)
		vault.addEventListener('input', update)
		if (target) target.addEventListener('input', update)
		if (job && place.value === 'vault') {
			api('GET', `/jobs/${job.id}/vault`).then((answer) => {
				keyState.textContent = answer.key ? t('The vault’s keys are kept: type its password only for another vault.') : t('No keys kept: type the vault’s password, else the job cannot write into it.')
			}).catch(() => null)
		}
		const section = el('fieldset', { class: 'harvester-save' },
			el('legend', { text: t('Save to') }),
			field(t('Save to'), place),
			vaultBox, insideBox, inboxNote, verifyBox, warning, passwordBox, immichNote, lockedBox, albumBox, account,
			el('div', { class: 'harvester-field-box' }, field(t('Tag as'), tagAs), tagHelp), refetchBox)
		return {
			section,
			update,
			// Whether Save asks for the files saved before again (shown: where they go changed).
			refetch: () => !refetchBox.hidden && refetch.checked,
			typed: () => place.value === 'vault' && Boolean(password.value),
			// After Save: the vault unlocked with the password typed (its keys kept), if one was.
			save: async (saved) => {
				if (place.value !== 'vault' || !password.value) return
				await api('PUT', `/jobs/${saved.id}/vault`, { password: password.value })
				password.value = ''
			},
		}
	}

	// The job's form; with sent (an address from ?fetch=), the new job fetches it once saved.
	function renderForm(root, job, prefill, sent) {
		const value = job || prefill || BLANK
		// The job saved so far: a new one is, after its first Save, saved again with PUT.
		let current = job
		// The zone its schedule runs in: a job keeps its own, a new one takes the person's.
		const zone = job ? job.timezone || 'UTC' : ZONE
		const name = el('input', { value: value.name, required: '' })
		// Required: a job made from a recipe file comes without one (the person chooses it).
		const target = el('input', { value: value.target, required: '' })
		// An on-demand job keeps a schedule to go back to in the field, unused.
		const schedule = el('input', { value: value.schedule || BLANK.schedule })
		// The schedule in words and its next runs in the person's time, as it is typed (the
		// server reads it as the executor does).
		const scheduleHint = el('p', { class: 'harvester-schedule', 'aria-live': 'polite' })
		let scheduleTimer
		const explainSchedule = () => {
			clearTimeout(scheduleTimer)
			scheduleTimer = setTimeout(async () => {
				try {
					const answer = await api('GET', `/schedule?expression=${encodeURIComponent(schedule.value.trim())}&timezone=${encodeURIComponent(zone)}`)
					scheduleHint.classList.toggle('harvester-error', Boolean(answer.error))
					if (answer.error) {
						scheduleHint.textContent = shown(answer.error, answer.error_l10n)
						return
					}
					const format = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
					const next = answer.next.map((at) => new Date(at * 1000).toLocaleString(undefined, format)).join(' · ')
					scheduleHint.replaceChildren(el('strong', { text: shown(answer.description, answer.description_l10n) }), el('br'),
						el('span', { class: 'harvester-muted', text: t('Next runs (your time): {next}', { next }) }))
				} catch (e) {
					scheduleHint.textContent = ''
				}
			}, 250)
		}
		schedule.addEventListener('input', explainSchedule)
		explainSchedule()
		const tags = el('input', { value: value.tags.join(', ') })
		const enabled = el('input', { type: 'checkbox' })
		enabled.checked = value.enabled !== false
		// On demand (sources with an address): no schedule, and maybe deleted after its run.
		const onDemandBox = el('input', { type: 'checkbox', 'data-field': 'on-demand' })
		onDemandBox.checked = !value.schedule
		const once = el('input', { type: 'checkbox', 'data-field': 'once' })
		once.checked = Boolean(value.once)
		const options = el('fieldset', {})
		const credentials = el('div', { class: 'harvester-credentials' })
		const error = el('p', { class: 'harvester-error', role: 'alert', id: 'harvester-form-error' })
		const chosen = sources.find((s) => s.name === value.source) || sources[0]
		const optionInputs = {}
		// Each option's own element (a checkbox, a list, a field), to mark one a refusal names.
		const optionFields = {}
		const demanded = () => Boolean(chosen.address) && onDemandBox.checked
		let page

		// The recorder's proposals, when the person chose to use them.
		function applySuggestions(suggestions) {
			if (suggestions.path && optionInputs.path) optionInputs.path.value = suggestions.path
			if (suggestions.tags) tags.value = [...new Set([...tags.value.split(',').map((tag) => tag.trim()).filter(Boolean), ...suggestions.tags])].join(', ')
		}

		options.append(el('legend', { text: t('How the files are fetched') }))
		// The source's essentials first; the other options in folded groups, each opened when one
		// of its options differs from its default and saying how many do.
		const groups = new Map()
		// [key, its box, shown_when] of the options shown only with another's values (showWhen).
		const conditional = []
		const differs = (key) => {
			const option = chosen.options[key]
			const now = optionInputs[key].value
			return typeof option.default === 'number' ? Number(now) !== option.default : String(now) !== String(option.default)
		}
		const groupOf = (name) => {
			if (!name) return options
			if (!groups.has(name)) {
				const changed = el('span', { class: 'harvester-muted' })
				const box = el('details', { class: 'harvester-group', 'data-group': name },
					el('summary', {}, el('span', { text: GROUPS()[name] || name }), changed))
				box.keys = []
				box.count = () => {
					const count = box.keys.filter(differs).length
					changed.textContent = count ? ` ${n('(%n changed)', '(%n changed)', count)}` : ''
					return count
				}
				box.addEventListener('input', box.count)
				box.addEventListener('change', box.count)
				groups.set(name, box)
			}
			return groups.get(name)
		}
		for (const [key, option] of Object.entries(chosen.options)) {
			// Save to and Tag as: their own section beside the folder (saveSection).
			if (option.group === 'save') continue
			// A saved job without the option (saved before it existed) has its value from before.
			const current = key in value.options ? value.options[key] : value.id && option.before != null ? option.before : option.default
			const into = groupOf(option.group)
			if (into !== options) into.keys.push(key)
			// Shown only while another option has one of some values (the server's shown_when):
			// its fields in a box of their own, which showWhen hides.
			const holder = option.shown_when && option.shown_when.length ? el('div', { 'data-option-box': key }) : into
			if (holder !== into) {
				into.append(holder)
				conditional.push([key, holder, option.shown_when])
			}
			if (option.kind === 'recipe') {
				const textarea = el('textarea', { rows: '10', class: 'harvester-recipe' })
				textarea.value = current
				optionInputs[key] = textarea
				optionFields[key] = textarea
				const leaks = el('div', { class: 'harvester-warning', 'aria-live': 'polite' })
				const checkLeaks = () => {
					let parsed = {}
					try {
						parsed = JSON.parse(textarea.value || '{}')
					} catch (e) {}
					leaks.replaceChildren(...leakedPasswords(parsed).map((text) => el('p', { text })))
				}
				textarea.addEventListener('input', checkLeaks)
				checkLeaks()
				// The steps from and to Chrome's Recorder (chromerecorder.py): what was left out or
				// changed, and what the recipe's check finds, beside the buttons.
				const chromeNotes = el('div', { class: 'harvester-chrome-notes', 'aria-live': 'polite' })
				const notes = (lines, kind = 'harvester-muted') => lines.map((line) => el('p', { class: kind, text: line }))
				const chromeFile = el('input', { type: 'file', accept: '.json,application/json', hidden: '', 'aria-label': t('A recording of Chrome’s Recorder') })
				chromeFile.addEventListener('change', async () => {
					const chosen = chromeFile.files[0]
					chromeFile.value = ''
					if (!chosen) return
					try {
						const answer = await api('POST', '/recipes/chrome/import', { text: await chosen.text(), recipe: textarea.value })
						textarea.value = JSON.stringify(answer.recipe, null, 2)
						textarea.dispatchEvent(new Event('input'))
						chromeNotes.replaceChildren(
							el('p', { text: n('%n step imported from Chrome’s Recorder: they replace the recipe’s steps (Save keeps them).', '%n steps imported from Chrome’s Recorder: they replace the recipe’s steps (Save keeps them).', answer.count) }),
							...notes(answer.warnings), ...notes(answer.problems, 'harvester-error'))
					} catch (e) {
						chromeNotes.replaceChildren(el('p', { class: 'harvester-error', role: 'alert', text: e.message }))
					}
				})
				const exportChrome = async () => {
					try {
						const answer = await api('POST', '/recipes/chrome/export', { recipe: textarea.value || '{}', title: (formBody().name || '').trim() })
						download(`${(answer.recording.title || 'recipe').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80)}.recording.json`, JSON.stringify(answer.recording, null, 2))
						chromeNotes.replaceChildren(el('p', { text: t('Exported for Chrome’s Recorder (DevTools, Recorder, Import recording).') }), ...notes(answer.warnings))
					} catch (e) {
						chromeNotes.replaceChildren(el('p', { class: 'harvester-error', role: 'alert', text: e.message }))
					}
				}
				holder.append(field(said(option.title), textarea, said(option.description)), leaks,
					el('div', { class: 'harvester-header-buttons' },
						el('button', {
							type: 'button',
							text: t('Record in the browser'),
							onclick: () => openRecorder(root, page, textarea, applySuggestions, () => Object.fromEntries(
								['path', 'download_url', 'max_pages', 'browser', 'http1', 'file_type', 'min_size', 'max_size', 'wait_pattern']
									.filter((name) => optionInputs[name]).map((name) => [name, optionInputs[name].value])), () => (current && current.id) || null),
						}),
						el('button', { type: 'button', text: t('Import from Chrome’s Recorder'), title: t('The steps of a recording of Chrome’s Recorder (DevTools, Recorder, Export as JSON) replace the recipe’s steps'), onclick: () => chromeFile.click() }),
						el('button', { type: 'button', text: t('Export for Chrome’s Recorder'), title: t('The recipe’s steps as a recording Chrome’s Recorder imports and replays'), onclick: exportChrome }),
						chromeFile),
					chromeNotes)
			} else {
				if (option.kind === 'flag') {
					// On or off, kept as 1 or 0 (as the jobs saved before the checkbox).
					const box = el('input', { type: 'checkbox', 'data-option': key })
					box.checked = Number(current) === 1
					optionInputs[key] = { get value() { return box.checked ? 1 : 0 } }
					optionFields[key] = box
					holder.append(el('label', { class: 'harvester-check' }, box,
						el('span', {}, el('strong', { text: optionTitle(key, option) }), el('br'), el('small', { class: 'harvester-muted', text: said(option.description) }))))
					continue
				}
				if (option.kind === 'job') {
					// One of the person's on-demand website jobs, kept as its ID (0: none); the list
					// comes as the jobs' list does, a job no longer there is none.
					const select = el('select', { 'data-option': key }, el('option', { value: '0', text: t('None') }))
					// Until the list is there, the job keeps what it had.
					let listed = false
					// Without one to choose, how to make one.
					const none = el('small', { class: 'harvester-field-help harvester-no-job', text: t('No on-demand website job yet: record one for the portal (Website, On demand) to hand it the links that open a page') })
					none.hidden = true
					api('GET', '/jobs?brief=1').then((jobs) => {
						const offered = jobs.filter((other) => onDemand(other) && other.source === 'site')
						select.append(...offered.map((other) => el('option', { value: String(other.id), text: `${other.name} (${other.target})` })))
						none.hidden = offered.length > 0
						select.value = String(current || 0)
						if (!select.value) select.value = '0'
						listed = true
					}).catch((e) => {
						// The job keeps what it had; the list says why it has no other jobs.
						unread.textContent = t('Your jobs could not be read: {error}', { error: e.message })
					})
					const unread = el('small', { class: 'harvester-error', role: 'alert' })
					optionInputs[key] = { get value() { return Number(listed ? select.value : current) || 0 } }
					optionFields[key] = select
					holder.append(field(optionTitle(key, option), select, said(option.description)), none, unread)
					continue
				}
				if (option.choices && option.choices.length) {
					// The values it may have; several (kept comma-separated) where it allows them.
					const chosen = String(current).split(',').map((v) => v.trim())
					const select = el('select', option.multiple ? { multiple: '', size: String(Math.min(option.choices.length, 7)) } : {},
						...option.choices.map((choice, index) => {
							const item = el('option', { value: choice, text: option.labels && option.labels[index] ? said(option.labels[index]) : choice })
							item.selected = chosen.includes(choice)
							return item
						}))
					optionInputs[key] = {
						get value() { return [...select.selectedOptions].map((item) => item.value).join(',') || option.default },
					}
					optionFields[key] = select
					holder.append(field(optionTitle(key, option), select, said(option.description)))
					continue
				}
				optionInputs[key] = optionInput(option, current)
				optionFields[key] = optionInputs[key]
				holder.append(field(optionTitle(key, option), optionInputs[key], said(option.description)))
				// A page to find in the browser first: a gallery, a channel, a feed, a repository.
				if (option.kind === 'url' && BROWSED.includes(chosen.name)) {
					const input = optionInputs[key]
					holder.append(el('button', {
						type: 'button',
						class: 'harvester-browse-button',
						text: t('Browse'),
						title: t('Find the page in Harvester’s browser and take its address into this field'),
						onclick: () => openBrowse(root, page, input),
					}))
				}
				const extra = optionHelp(option, optionInputs[key])
				if (extra) optionInputs[key].after(extra)
				if (option.suggestions && option.suggestions.length) (extra || optionInputs[key]).after(suggestionChips(optionInputs[key], option.suggestions))
				if (option.unit) {
					// A size in readable units beside the number, as it is typed.
					const readable = el('small', { class: 'harvester-size' })
					const update = () => { readable.textContent = sizeHint(optionInputs[key].value, option.unit) }
					optionInputs[key].addEventListener('input', update)
					optionInputs[key].after(readable)
					update()
				}
			}
		}
		for (const box of groups.values()) {
			box.open = box.count() > 0
			options.append(box)
		}
		// The options shown only with some values of another (a mail job's Fetch): hidden
		// otherwise, and a group whose options are all hidden with them. The job keeps their values.
		const showWhen = () => {
			const hidden = new Set()
			for (const [key, holder, [other, ...values]] of conditional) {
				holder.hidden = Boolean(optionInputs[other]) && !values.includes(String(optionInputs[other].value))
				if (holder.hidden) hidden.add(key)
			}
			for (const box of groups.values()) box.hidden = box.keys.length > 0 && box.keys.every((key) => hidden.has(key))
		}
		options.addEventListener('change', showWhen)
		showWhen()
		const folderBox = field(t('Folder'), target, t('In your files, e.g. /Magazines/iX.'))
		const saving = saveSection(value, chosen, optionInputs, optionFields, folderBox.querySelector('small'), job, target)
		saving.update()

		const save = el('button', { class: 'primary', type: 'submit', form: 'harvester-job-form', text: t('Save') })
		// The job as the form holds it, as Save sends it (and Export recipe, Save as template).
		const formBody = () => ({
			name: name.value,
			source: chosen.name,
			target: target.value,
			schedule: demanded() ? '' : schedule.value,
			once: demanded() && once.checked,
			timezone: zone,
			tags: tags.value.split(','),
			enabled: enabled.checked,
			options: Object.fromEntries(Object.entries(optionInputs).map(([key, input]) =>
				[key, typeof chosen.options[key].default === 'number' ? Number(input.value) : input.value])),
		})
		// The field a refusal names, if it names one: marked invalid, described by the error, its
		// group opened and the keyboard in it.
		const invalid = (refusal) => {
			const fields = { name, target, schedule, tags, ...optionFields }
			const titled = Object.keys(chosen.options).find((key) => (refusal.sent || '').startsWith(`${key === 'home' ? `Through ${chosen.options[key].proxy}` : chosen.options[key].title} `))
			const named = [...(refusal.fields || []), titled].find((key) => key && fields[key])
			if (!named) return
			const node = fields[named]
			node.setAttribute('aria-invalid', 'true')
			node.dataset.describedby = node.getAttribute('aria-describedby') || ''
			node.setAttribute('aria-describedby', `${error.id} ${node.dataset.describedby}`.trim())
			const group = node.closest('details')
			if (group) group.open = true
			node.focus()
		}
		const heading = el('span', { text: job ? t('Edit {name}', { name: job.name }) : t('New job: {source}', { source: said(chosen.title) }) })
		const form = el('form', {
			id: 'harvester-job-form',
			class: 'harvester-form',
			onsubmit: async (event) => {
				event.preventDefault()
				if (save.disabled) return
				// Not part of the job (an exported recipe has none): what this Save does.
				const body = { ...formBody(), refetch: saving.refetch() }
				save.disabled = true
				save.textContent = t('Saving…')
				error.textContent = ''
				for (const node of form.querySelectorAll('[aria-invalid]')) {
					node.removeAttribute('aria-invalid')
					if (node.dataset.describedby) node.setAttribute('aria-describedby', node.dataset.describedby)
					else node.removeAttribute('aria-describedby')
				}
				try {
					current = await api(current ? 'PUT' : 'POST', current ? `/jobs/${current.id}` : '/jobs', body)
					heading.textContent = t('Edit {name}', { name: current.name })
				} catch (e) {
					error.textContent = e.message
					save.disabled = false
					save.textContent = t('Save')
					invalid(e)
					return
				}
				// The account typed with it is saved too, never left behind; if that fails, the form
				// stays with what was typed, and Save tries again.
				try {
					await credentials.save(current)
				} catch (e) {
					error.textContent = t('The job is saved, its account is not: {error}', { error: e.message })
					save.disabled = false
					save.textContent = t('Save')
					return
				}
				// The vault's password typed: the vault unlocked with it, its keys kept for the job.
				try {
					await saving.save(current)
				} catch (e) {
					error.textContent = t('The job is saved, its vault is not unlocked: {error}', { error: e.message })
					save.disabled = false
					save.textContent = t('Save')
					return
				}
				// Made from an address sent to Harvester: it fetches that address now.
				if (sent && onDemand(current)) {
					try {
						await sendTo(current, sent)
					} catch (e) {
						notices[current.id] = t('The address is not fetched: {error}', { error: e.message })
					}
				}
				show(root)
			},
		},
		el('h2', { class: 'harvester-with-icon' }, icon(chosen.name), heading),
		field(t('Name'), name),
		folderBox,
		saving.section,
		chosen.address ? el('label', { class: 'harvester-check' }, onDemandBox,
			el('span', {}, el('strong', { text: t('On demand') }), el('br'),
				el('small', { class: 'harvester-muted', text: t('No schedule: it runs when you send it an address (Fetch a URL…, or Send to Harvester from any page), in place of its own, which may stay empty.') }))) : '',
		el('div', { class: 'harvester-scheduled' },
			field(t('Schedule'), schedule, zone === ZONE
				? t('Cron: minute hour day month weekday, in your time zone ({zone}). 0 6 * * * is daily at 06:00.', { zone })
				: t('Cron: minute hour day month weekday, in the job’s time zone ({zone}). 0 6 * * * is daily at 06:00.', { zone })),
			scheduleHint),
		el('label', { class: 'harvester-check harvester-once' }, once,
			el('span', { text: t('Delete the job after a run that went through (its files stay; one that failed keeps it, to say why)') })),
		field(t('Tags'), tags, t('Comma-separated; may use the link’s values, e.g. {year}. A tag whose value a file lacks is left out.', { year: '{year}' })),
		tagValues(tags, chosen.tag_values || []),
		el('label', { class: 'harvester-check harvester-scheduled' }, enabled, el('span', { text: t('Enabled: runs on its schedule') })),
		options)
		// A schedule's fields, or (on demand) whether it goes after its run.
		const showMode = () => {
			for (const part of form.querySelectorAll('.harvester-scheduled')) part.hidden = demanded()
			form.querySelector('.harvester-once').hidden = !demanded()
		}
		onDemandBox.addEventListener('change', showMode)
		showMode()
		// Below the field, now that it is in its label.
		schedule.after(suggestionChips(schedule, SCHEDULES()))
		// Save and Back below the account, which Save stores with the job; Enter in the account's
		// one-line fields saves as it does in the form's (the wizard's fields answer the wizard).
		credentials.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' && event.target.matches('input') && !event.target.closest('.harvester-wizard')) {
				event.preventDefault()
				form.requestSubmit(save)
			}
		})
		const back = el('button', {
			type: 'button',
			text: t('Back to the jobs'),
			onclick: async () => {
				if ((!credentials.typed() && !saving.typed()) || await ask(t('Leave without saving the account you typed?'), t('Leave'))) show(root)
			},
		})
		// The recipe as a file to keep or share, or as a template of the person's own: the server
		// checks the form as Save does, and leaves out the account, session and folder.
		const notice = el('p', { class: 'harvester-muted', role: 'status' })
		const exportButton = el('button', {
			type: 'button',
			text: t('Export recipe'),
			title: t('Download the job’s recipe and settings as a file (without its account, session and folder)'),
			onclick: async () => {
				error.textContent = ''
				notice.textContent = ''
				try {
					const file = await api('POST', '/recipes/export', { ...formBody(), target: target.value || '/' })
					download(`${(file.name || 'recipe').replace(/[\\/:*?"<>|]+/g, '-')}.harvester.json`, JSON.stringify(file, null, 2))
					notice.textContent = t('Exported: without the account, session and folder.')
				} catch (e) {
					error.textContent = e.message
				}
			},
		})
		const templateButton = el('button', {
			type: 'button',
			text: t('Save as template'),
			title: t('Keep this job as a template of your own on the New job page (without its account, session and folder)'),
			onclick: async () => {
				error.textContent = ''
				notice.textContent = ''
				try {
					await api('POST', '/templates', { ...formBody(), target: target.value || '/' })
					notice.textContent = t('Saved as your template: New job lists it.')
				} catch (e) {
					error.textContent = e.message
				}
			},
		})
		page = el('div', {}, form, credentials, tryPanel(chosen, () => ({ ...formBody(), name: name.value || said(chosen.title), target: target.value || '/' }), () => (current ? current.id : null), credentials, (key, chosenValue) => {
			// A value the try offers (a mailbox's folder) into its option's field, as if typed.
			const input = optionInputs[key]
			if (!input) return
			input.value = chosenValue
			input.dispatchEvent(new Event('input', { bubbles: true }))
			input.focus()
		}),
			el('div', { class: 'harvester-form-actions' }, error, save, back, exportButton, templateButton, notice))
		root.replaceChildren(page)
		name.focus()
		renderCredentials(credentials, job, chosen)
	}

	async function show(root, known = {}) {
		try {
			await renderJobs(root, known)
		} catch (e) {
			root.replaceChildren(el('p', { class: 'harvester-error', role: 'alert', text: `Harvester: ${e.message}` }))
		}
	}

	// Nextcloud's look: its colours, radii and spacing variables, its buttons and inputs.
	document.head.append(el('style', {}, `
		#harvester {
			flex: 1 1 auto; min-width: 0; overflow: auto;
			background: var(--color-main-background); color: var(--color-main-text);
			border-radius: var(--body-container-radius, var(--border-radius-large));
			padding: calc(var(--default-grid-baseline, 4px) * 6) calc(var(--default-grid-baseline, 4px) * 8);
		}
		#harvester h2 { margin: 0 0 4px; font-size: 1.5em; }
		#harvester h3 { margin: 16px 0 8px; font-size: 1.15em; }
		#harvester .harvester-muted { color: var(--color-text-maxcontrast); }
		#harvester .harvester-steps .harvester-optional { margin: 0 4px 0 0; width: 24px; height: 24px; vertical-align: middle; }
		#harvester .harvester-steps .harvester-hint { font-size: 90%; }
		#harvester .harvester-steps .harvester-step-tools { flex: none; margin-inline-start: auto; margin-top: -5px; white-space: nowrap; }
		#harvester .harvester-steps .harvester-step-tools { display: inline-flex; gap: 2px; vertical-align: middle; }
		#harvester .harvester-steps .harvester-step-tool { min-width: 34px; min-height: 34px; margin: 0; padding: 0; border: none; border-radius: var(--border-radius); background: none; color: var(--color-main-text); font-size: 16px; line-height: 1; cursor: pointer; }
		#harvester .harvester-steps .harvester-step-tool:hover:not(:disabled) { background: var(--color-background-hover); }
		#harvester .harvester-steps .harvester-step-tool:disabled { opacity: 0.4; cursor: default; }
		#harvester .harvester-steps .harvester-optional-label { white-space: nowrap; }
		#harvester .harvester-steps .harvester-step-details { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: 6px 0 0; padding-top: 6px; border-top: 1px dashed var(--color-border); }
		/* Each step a card: a coloured edge (its test's outcome, else neutral), its number first. */
		#harvester .harvester-steps .harvester-step-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
		#harvester .harvester-steps .harvester-step { padding: 8px 10px; border: 1px solid var(--color-border-dark); border-inline-start: 4px solid var(--color-border-maxcontrast); border-radius: var(--border-radius-large); background: var(--color-main-background); }
		#harvester .harvester-steps .harvester-step:hover { background: var(--color-background-hover); }
		#harvester .harvester-steps .harvester-step:focus-within { border-color: var(--color-primary-element); }
		#harvester .harvester-steps .harvester-step-head { display: flex; align-items: flex-start; gap: 6px; }
		#harvester .harvester-steps .harvester-step-badge { flex: none; min-width: 24px; height: 24px; padding: 0 6px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; font-weight: bold; background: var(--color-primary-element-light); color: var(--color-primary-element-light-text, var(--color-main-text)); }
		#harvester .harvester-steps .harvester-step-text { flex: 1 1 auto; min-width: 0; padding-top: 2px; font-weight: 600; }
		#harvester .harvester-steps .harvester-step-mark { padding-top: 4px; }
		#harvester .harvester-steps .harvester-step-switches { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 4px; }
		#harvester .harvester-steps .harvester-step.harvester-step-passed { border-inline-start-color: var(--color-success); }
		#harvester .harvester-steps .harvester-step.harvester-step-failed { border-inline-start-color: var(--color-error); }
		#harvester .harvester-steps .harvester-step.harvester-step-skipped, #harvester .harvester-steps .harvester-step.harvester-step-session { border-inline-start-style: dashed; }
		#harvester .harvester-person-step { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; }
		#harvester .harvester-steps .harvester-step-details select, #harvester .harvester-steps .harvester-step-value { min-height: 34px; margin: 0; }
		#harvester .harvester-steps .harvester-step-number { width: 5em; min-height: 0; margin: 0 2px; }
		#harvester .harvester-steps .harvester-step-timing summary { cursor: pointer; color: var(--color-text-maxcontrast); }
		#harvester .harvester-steps .harvester-step-timing label { white-space: nowrap; }
		#harvester .harvester-steps li.harvester-step-current { outline: 2px solid var(--color-primary-element); outline-offset: 1px; background: var(--color-primary-element-light, var(--color-background-hover)); }
		#harvester .harvester-steps li.harvester-step-failed.harvester-step-current { outline-color: var(--color-error); cursor: pointer; }
		#harvester .harvester-steps .harvester-step-mark { font-weight: bold; white-space: nowrap; }
		#harvester .harvester-steps .harvester-step-passed .harvester-step-mark { color: var(--color-success-text, var(--color-success)); }
		#harvester .harvester-steps .harvester-step-failed .harvester-step-mark { color: var(--color-error-text, var(--color-error)); }
		#harvester .harvester-steps .harvester-step-skipped .harvester-step-mark, #harvester .harvester-steps .harvester-step-session .harvester-step-mark { color: var(--color-text-maxcontrast); }
		#harvester .harvester-placing:not(:empty), #harvester .harvester-cleared:not(:empty) { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin: 4px 0; }
		#harvester .harvester-warning p { margin: 4px 0; padding: 4px 8px; border-inline-start: 3px solid var(--color-warning); color: var(--color-warning-text, var(--color-main-text)); }
		#harvester .harvester-where { display: block; color: var(--color-text-maxcontrast); }
		#harvester .harvester-cookies-panel { max-height: 50vh; overflow: auto; padding: 8px; border: 1px solid var(--color-border); border-radius: var(--border-radius); background: var(--color-main-background); }
		#harvester .harvester-cookies { border-collapse: collapse; overflow-wrap: anywhere; }
		#harvester .harvester-cookies th, #harvester .harvester-cookies td { padding: 2px 6px; text-align: left; vertical-align: top; }
		#harvester .harvester-cookie-value { white-space: pre-wrap; }
		#harvester .harvester-network { margin: 4px 0; }
		#harvester .harvester-json-body { width: 100%; font-family: monospace; font-size: 12px; }
		#harvester .harvester-preview { max-height: 320px; overflow: auto; margin: 6px 0; padding: 8px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--color-background-dark); border-radius: var(--border-radius); }
		#harvester .harvester-network.harvester-proxied { color: var(--color-success-text, var(--color-success)); }
		#harvester .harvester-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
		#harvester .harvester-header p { margin: 0; }
		#harvester .harvester-loading { display: flex; align-items: center; gap: 8px; color: var(--color-text-maxcontrast); }
		#harvester .harvester-loading .icon-loading-small { position: relative; display: inline-block; width: 16px; height: 16px; }
		#harvester .harvester-empty { padding: 48px 0; text-align: center; }
		#harvester table { width: 100%; border-collapse: collapse; }
		#harvester th { text-align: start; font-weight: normal; color: var(--color-text-maxcontrast); padding: 8px; border-bottom: 1px solid var(--color-border); }
		#harvester td { padding: 10px 8px; border-bottom: 1px solid var(--color-border); vertical-align: top; white-space: normal; }
		#harvester tbody tr:hover { background: var(--color-background-hover); }
		#harvester .harvester-actions { text-align: end; }
		#harvester .harvester-actions button { margin-block-end: 4px; }
		#harvester td code { white-space: nowrap; }
		#harvester .harvester-message { max-width: 420px; overflow-wrap: anywhere; white-space: normal; }
		#harvester .harvester-actions button { margin-inline-start: 4px; }
		#harvester .harvester-chip { display: inline-block; margin: 0 4px 2px 0; padding: 0 8px; border-radius: var(--border-radius-pill, 999px); background: var(--color-background-dark); color: var(--color-main-text); font-size: 0.9em; }
		#harvester .harvester-status { display: inline-block; padding: 0 8px; border-radius: var(--border-radius-pill, 999px); font-size: 0.9em; background: var(--color-background-dark); }
		/* A state's colour as a light tint of it behind its text colour, readable in both themes
		   (the text colours are made for the page's background, not for the full colour). */
		#harvester .harvester-status-ok { background: color-mix(in srgb, var(--color-success) 15%, transparent); color: var(--color-success-text, var(--color-main-text)); }
		#harvester .harvester-status-failed, #harvester .harvester-status-auth { background: color-mix(in srgb, var(--color-error) 15%, transparent); color: var(--color-error-text, var(--color-main-text)); }
		#harvester .harvester-status-changed, #harvester .harvester-status-held, #harvester .harvester-status-challenge, #harvester .harvester-status-asking { background: color-mix(in srgb, var(--color-warning) 15%, transparent); color: var(--color-warning-text, var(--color-main-text)); }
		#harvester .harvester-progress { margin-top: 24px; }
		#harvester .harvester-progress-head { display: flex; gap: 12px; align-items: center; }
		#harvester .harvester-progress-head h3 { margin: 0; }
		#harvester .harvester-log-list { list-style: none; margin: 0; padding: 0; }
		#harvester .harvester-log { margin: 8px 0 0; padding: 8px 12px; max-height: 320px; overflow: auto;
			font-family: var(--font-face-monospace, monospace); font-size: 13px;
			background: var(--color-background-dark); border-radius: var(--border-radius-large); }
		#harvester .harvester-log li { display: flex; gap: 10px; padding: 1px 0; }
		#harvester .harvester-log time { color: var(--color-text-maxcontrast); flex: none; }
		#harvester .harvester-log-job { color: var(--color-main-text); font-weight: bold; flex: none; }
		#harvester .harvester-log-text { overflow-wrap: anywhere; }
		#harvester .harvester-log-error .harvester-log-text { color: var(--color-error-text, var(--color-error)); }
		#harvester .harvester-log-warning .harvester-log-text { color: var(--color-warning-text, var(--color-warning)); font-weight: bold; }
		#harvester .harvester-log-done .harvester-log-text { color: var(--color-success-text, var(--color-success)); font-weight: bold; }
		#harvester .harvester-status-running { background: var(--color-primary-element); color: var(--color-primary-element-text); }
		#harvester .harvester-status-queued { background: var(--color-primary-element-light); color: var(--color-primary-element-light-text, var(--color-main-text)); }
		#harvester .harvester-asking { display: flex; flex-wrap: wrap; align-items: end; gap: 6px; margin-top: 4px; }
		#harvester .harvester-asking label { display: flex; flex-direction: column; }
		#harvester .harvester-asking small { flex-basis: 100%; }
		#harvester .harvester-field { display: flex; flex-direction: column; gap: 2px; margin: 12px 0; max-width: 700px; }
		#harvester .harvester-field > span { font-weight: bold; }
		#harvester .harvester-check { display: flex; align-items: center; gap: 8px; margin: 12px 0; }
		#harvester .harvester-field small, #harvester .harvester-field-help { color: var(--color-text-maxcontrast); }
		#harvester .harvester-field-box { margin: 12px 0; max-width: 700px; }
		#harvester .harvester-field-box > .harvester-field { margin: 0; }
		#harvester .harvester-field-help { display: block; margin-top: 2px; }
		#harvester .harvester-field:has(> [required]) > span::after { content: " *" / ""; color: var(--color-error-text, var(--color-error)); }
		#harvester .harvester-size { font-variant-numeric: tabular-nums; }
		#harvester .harvester-with-icon { display: flex; align-items: center; gap: 8px; }
		#harvester .harvester-icon { flex: none; color: var(--color-primary-element); }
		#harvester td.harvester-with-icon { display: table-cell; white-space: nowrap; }
		#harvester td.harvester-with-icon .harvester-icon { vertical-align: middle; margin-inline-end: 6px; }
		#harvester .harvester-code { font-family: var(--font-face-monospace, monospace); }
		#harvester .harvester-check-result { color: var(--color-success-text, var(--color-success)); }
		#harvester .harvester-check-result.harvester-error { color: var(--color-error-text, var(--color-error)); }
		#harvester .harvester-values { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 4px; }
		#harvester .harvester-values .harvester-chip { border: none; min-height: 0; padding: 2px 8px; cursor: pointer; font-family: var(--font-face-monospace, monospace); }
		#harvester .harvester-values .harvester-chip[aria-pressed="true"] { background: var(--color-primary-element-light, var(--color-primary-light)); color: var(--color-primary-element-light-text, var(--color-main-text)); outline: 1px solid var(--color-primary-element, var(--color-primary)); }
		#harvester .harvester-values .harvester-chip:hover { background: var(--color-primary-element-light); }
		#harvester .harvester-schedule { margin: -4px 0 12px; max-width: 700px; }
		#harvester select[multiple] { height: auto; min-height: 0; padding: 4px; }
		#harvester select[multiple] option { padding: 2px 8px; border-radius: var(--border-radius); }
		#harvester .harvester-field input:not([type=checkbox]), #harvester .harvester-field select, #harvester .harvester-field textarea { width: 100%; margin: 0; }
		#harvester fieldset { border: 1px solid var(--color-border); border-radius: var(--border-radius-large); padding: 8px 16px; margin: 16px 0; max-width: 760px; }
		#harvester legend { padding: 0 4px; font-weight: bold; }
		#harvester form > button, #harvester .harvester-form-actions button, #harvester .harvester-card button { margin: 8px 8px 0 0; }
		/* Save and the others stay in sight at the window's foot while the form scrolls. */
		#harvester .harvester-form-actions { position: sticky; bottom: calc(var(--default-grid-baseline, 4px) * -6); z-index: 2; margin-top: 16px; padding: 4px 0 12px; border-top: 1px solid var(--color-border); background: var(--color-main-background); }
		#harvester .harvester-group { margin: 12px 0; border-top: 1px solid var(--color-border); padding-top: 8px; }
		#harvester .harvester-group > summary { cursor: pointer; font-weight: bold; padding: 4px 0; }
		#harvester .harvester-error { color: var(--color-error-text, var(--color-error)); }
		#harvester [aria-invalid="true"] { border-color: var(--color-error); }
		#harvester .harvester-credentials { margin-top: 24px; max-width: 760px; }
		#harvester .harvester-load { margin: -8px 0 12px; font-variant-numeric: tabular-nums; }
		#harvester .harvester-fetches { list-style: none; margin: 4px 0 0; padding: 0; max-width: 420px; overflow-wrap: anywhere; }
		#harvester .harvester-fetch { display: flex; gap: 8px; align-items: center; max-width: 760px; }
		#harvester .harvester-fetch input { flex: 1; margin: 0; }
		#harvester .harvester-send { margin-top: 24px; max-width: 760px; }
		#harvester .harvester-send summary { cursor: pointer; font-weight: bold; }
		#harvester .harvester-bookmarklet { display: inline-block; padding: 4px 12px; border: 1px dashed var(--color-primary-element); border-radius: var(--border-radius-pill, 999px); cursor: grab; }
		#harvester .harvester-sent { overflow-wrap: anywhere; }
		#harvester .harvester-send-kinds { display: flex; flex-wrap: wrap; gap: 8px; }
		#harvester [hidden] { display: none !important; }
		/* Centred in the window at any width: its size includes its padding, it is never larger
		   than the window (its content scrolls), whatever margins Nextcloud's styles give. */
		#harvester .harvester-dialog { position: fixed; inset: 0; margin: auto; box-sizing: border-box; max-height: calc(100dvh - 32px); overflow: auto; max-width: min(480px, calc(100vw - 32px)); padding: 20px 24px 16px; border: none; border-radius: var(--border-radius-large); background: var(--color-main-background); color: var(--color-main-text); box-shadow: 0 0 40px var(--color-box-shadow); }
		#harvester .harvester-dialog::backdrop { background: rgba(0, 0, 0, 0.5); }
		#harvester .harvester-dialog p { margin: 0 0 16px; }
		#harvester .harvester-dialog-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
		#harvester .harvester-dialog-buttons button { margin: 0; }
		/* Read by screen readers, not shown. */
		#harvester .harvester-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
		#harvester .harvester-wizard h3 { margin-top: 0; }
		#harvester .harvester-wizard-help { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--color-text-maxcontrast); }
		#harvester .harvester-wizard pre { white-space: pre-wrap; overflow-wrap: anywhere; padding: 8px 12px; background: var(--color-background-dark); border-radius: var(--border-radius); }
		#harvester .harvester-wizard button { margin: 8px 8px 0 0; }
		#harvester .harvester-kinds { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; margin-bottom: 8px; }
		#harvester .harvester-kinds .harvester-card { margin: 0; max-width: none; display: flex; flex-direction: column; }
		#harvester .harvester-kinds .harvester-card p { flex: 1; }
		#harvester .harvester-card { border: 1px solid var(--color-border); border-radius: var(--border-radius-large); padding: 12px 16px; margin: 12px 0; max-width: 760px; }
		#harvester .harvester-recipe, #harvester .harvester-pattern { font-family: var(--font-face-monospace, monospace); }
		#harvester .harvester-toolbar { display: flex; flex-wrap: wrap; gap: 4px; margin: 8px 0; align-items: center; }
		#harvester .harvester-toolbar button { margin: 0; }
		#harvester .harvester-toolbar-end { display: flex; flex-wrap: nowrap; gap: 4px; margin-inline-start: auto; }
		#harvester .harvester-url { flex: 1 1 14em; min-width: 10em; margin: 0; }
		#harvester .harvester-test-summary { margin: 4px 0 8px; padding: 4px 10px; border-radius: var(--border-radius); font-weight: bold; }
		#harvester .harvester-test-ok { background: color-mix(in srgb, var(--color-success) 15%, transparent); color: var(--color-success-text, var(--color-main-text)); }
		#harvester .harvester-test-failed { background: color-mix(in srgb, var(--color-error) 15%, transparent); color: var(--color-error-text, var(--color-main-text)); }
		#harvester .harvester-test-empty { background: color-mix(in srgb, var(--color-warning) 15%, transparent); color: var(--color-warning-text, var(--color-main-text)); }
		#harvester .harvester-test-stopped { background: var(--color-background-dark); }
		#harvester .harvester-modes { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 8px 0; padding: 0; border: 0; max-width: none; }
		#harvester .harvester-modes label { white-space: nowrap; }
		#harvester .harvester-stage { display: flex; gap: 12px; align-items: flex-start; margin-top: 8px; }
		#harvester .harvester-screen-box { flex: 3; min-width: 0; max-width: calc((100vh - 260px) * 1.6); position: relative; }
		#harvester .harvester-screen {
			display: block; width: 100%; aspect-ratio: 1280 / 800;
			border: 1px solid var(--color-border); border-radius: var(--border-radius); background: var(--color-background-dark); cursor: default;
		}
		#harvester .harvester-keys { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; resize: none; pointer-events: none; border: 0; padding: 0; }
		#harvester .harvester-screen:not([src]) { visibility: hidden; }
		#harvester .harvester-screen-notice { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center; color: var(--color-text-maxcontrast); }
		#harvester .harvester-screen-notice[hidden] { display: none; }
		#harvester .harvester-screen-box:focus-within .harvester-screen { outline: 2px solid var(--color-primary-element); }
		#harvester .harvester-keys-hint { position: absolute; left: 8px; bottom: 8px; padding: 2px 8px; border-radius: var(--border-radius); background: var(--color-main-background); color: var(--color-main-text); box-shadow: 0 1px 4px var(--color-box-shadow); opacity: 0; pointer-events: none; }
		#harvester .harvester-screen-box:focus-within .harvester-keys-hint { opacity: 0.92; }
		#harvester .harvester-drawer-switch { display: none; }
		#harvester .harvester-overlay-toggle { display: none; }
		/* A full window: the screen fills it, the controls float over it, the recipe is a drawer. */
		#harvester .harvester-wide { position: fixed; inset: 0; z-index: 3000; margin: 0; padding: 0; background: var(--color-main-background); }
		#harvester .harvester-wide > h2, #harvester .harvester-wide > p, #harvester .harvester-wide .harvester-header { display: none; }
		#harvester .harvester-wide .harvester-stage { position: absolute; inset: 0; margin: 0; }
		#harvester .harvester-wide .harvester-screen-box { flex: 1; max-width: none; height: 100%; }
		#harvester .harvester-wide .harvester-screen { width: 100%; height: 100%; aspect-ratio: auto; object-fit: contain; border: 0; border-radius: 0; }
		#harvester .harvester-wide .harvester-overlay { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); z-index: 2;
			width: min(1100px, calc(100% - 32px)); padding: 6px 10px; border-radius: var(--border-radius-large);
			background: color-mix(in srgb, var(--color-main-background) 88%, transparent); box-shadow: 0 2px 12px var(--color-box-shadow); }
		#harvester .harvester-wide .harvester-overlay-toggle { display: inline-block; float: inline-end; }
		#harvester .harvester-wide .harvester-overlay-hidden { width: auto; left: auto; right: 8px; transform: none; }
		#harvester .harvester-wide .harvester-overlay-hidden > :not(.harvester-overlay-toggle) { display: none; }
		#harvester .harvester-wide .harvester-drawer-switch { display: inline-block; }
		#harvester .harvester-wide .harvester-steps { display: none; position: absolute; top: 0; right: 0; bottom: 0; z-index: 1;
			width: min(380px, 90vw); max-height: none; padding: 72px 12px 12px; background: var(--color-main-background);
			box-shadow: -2px 0 12px var(--color-box-shadow); }
		#harvester .harvester-wide.harvester-drawer-open .harvester-steps { display: block; }
		#harvester .harvester-wide-switch[aria-pressed="true"] { background: var(--color-primary-element-light); }
		#harvester .harvester-steps { flex: 1; min-width: 300px; max-height: 80vh; overflow: auto; overflow-wrap: anywhere; font-size: 90%; }
		#harvester .harvester-level { border-inline-start: 3px solid var(--color-primary-element); padding-inline-start: 8px; margin: 8px 0; }
		#harvester .harvester-level-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
		#harvester .harvester-level-head h3, #harvester .harvester-level-head h4 { margin-inline-end: auto; }
		#harvester .harvester-click { display: block; margin: 4px 0; }
		#harvester .harvester-test-pages { padding-inline-start: 20px; }
		#harvester .harvester-shot-image { display: block; max-width: 100%; height: auto; border: 1px solid var(--color-border); border-radius: var(--border-radius); }
		/* An action in a row (Cancel a fetch, Undo, Show): a button without its background until
		   the pointer is on it, as Nextcloud's tertiary buttons. */
		/* An action of lesser weight: underlined in the text's colour (the primary colour on the
		   darker backgrounds falls below 4.5:1 in the dark theme), and 24 px high at least. */
		#harvester .harvester-tertiary { min-height: 24px; margin: 0 0 0 4px; padding: 2px 8px; border: none; border-radius: var(--border-radius); background: none; color: var(--color-main-text); font-weight: bold; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
		#harvester .harvester-tertiary:hover:not(:disabled) { background: var(--color-background-hover); }
		#harvester .harvester-browse-button { margin: -4px 0 12px; }
		#harvester .harvester-try { margin-top: 24px; max-width: 760px; }
		#harvester .harvester-try-items, #harvester .harvester-try-notes { margin: 4px 0; padding: 0; list-style: none; overflow-wrap: anywhere; }
		#harvester .harvester-try-items li { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; padding: 4px 0; border-bottom: 1px solid var(--color-border); }
		#harvester .harvester-try-items small { flex-basis: 100%; }
		#harvester .harvester-try-notes li { padding: 2px 0; }
		#harvester .harvester-try-state { font-size: 90%; padding: 0 6px; border-radius: var(--border-radius); background: var(--color-background-dark); }
		#harvester .harvester-try-fetch { background: color-mix(in srgb, var(--color-success) 15%, transparent); }
		#harvester .harvester-try-problem { background: color-mix(in srgb, var(--color-error) 15%, transparent); }
		/* A narrow window: the recorder's screen above its steps, at the full width. */
		@media (max-width: 800px) {
			#harvester .harvester-stage { flex-direction: column; align-items: stretch; }
			#harvester .harvester-recorder:not(.harvester-wide) .harvester-screen-box { flex: none; max-width: none; }
			#harvester .harvester-recorder:not(.harvester-wide) .harvester-steps { min-width: 0; max-height: none; }
		}
		/* A phone: the jobs as cards, a header's parts one below the other, the log's lines wrapped. */
		@media (max-width: 700px) {
			#harvester { padding: 16px 12px; }
			#harvester .harvester-header { flex-direction: column; align-items: stretch; gap: 8px; }
			#harvester .harvester-jobs thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
			#harvester .harvester-jobs, #harvester .harvester-jobs tbody, #harvester .harvester-jobs tr, #harvester .harvester-jobs td { display: block; }
			#harvester .harvester-jobs tr { padding: 10px 0; border-bottom: 1px solid var(--color-border); }
			#harvester .harvester-jobs td { padding: 2px 0; border: 0; }
			#harvester .harvester-jobs td:empty { display: none; }
			#harvester .harvester-jobs td[data-label]::before { content: attr(data-label) ": "; color: var(--color-text-maxcontrast); }
			#harvester .harvester-jobs td.harvester-with-icon { display: flex; white-space: normal; }
			#harvester .harvester-jobs td.harvester-with-icon .harvester-icon { margin: 0; }
			#harvester .harvester-jobs td code { white-space: normal; overflow-wrap: anywhere; }
			#harvester .harvester-jobs .harvester-actions { display: flex; flex-wrap: wrap; gap: 4px; padding-top: 6px; text-align: start; }
			#harvester .harvester-jobs .harvester-actions button { margin: 0; }
			#harvester .harvester-message { max-width: none; }
			#harvester .harvester-fetch { flex-wrap: wrap; }
			#harvester .harvester-log { padding: 8px; }
			#harvester .harvester-log li { flex-wrap: wrap; gap: 0 8px; padding: 2px 0; }
			#harvester .harvester-log-text { flex-basis: 100%; }
		}
		#harvester .harvester-vault-warning p { margin: 4px 0; padding: 4px 8px; border-inline-start: 3px solid var(--color-error); font-weight: bold; }
		#harvester .harvester-header-buttons { display: flex; flex-wrap: wrap; gap: 4px; }
		#harvester .harvester-save { border: 1px solid var(--color-border); border-radius: var(--border-radius-large); padding: 8px 12px; margin: 8px 0; max-width: 760px; }
		#harvester .harvester-immich-buttons { display: flex; flex-wrap: wrap; gap: 4px; }
		#harvester .harvester-off-reason { display: block; margin: 0 0 8px 28px; color: var(--color-text-maxcontrast); }
		#harvester .harvester-crumbs { display: flex; flex-wrap: wrap; gap: 2px; margin: 8px 0; }
		#harvester .harvester-gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; list-style: none; padding: 0; margin: 12px 0; }
		#harvester .harvester-thumb { display: flex; flex-direction: column; align-items: center; width: 100%; height: auto; min-height: 140px; padding: 4px; margin: 0; overflow: hidden; }
		#harvester .harvester-thumb img { width: 100%; height: 120px; object-fit: cover; border-radius: var(--border-radius); }
		#harvester .harvester-thumb-icon { font-size: 48px; line-height: 120px; }
		#harvester .harvester-thumb-name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.9em; }
		#harvester .harvester-file-list { list-style: none; padding: 0; margin: 12px 0; }
		#harvester .harvester-file-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 4px 0; border-bottom: 1px solid var(--color-border); }
		#harvester .harvester-file-list code { overflow-wrap: anywhere; }
		#harvester .harvester-library-tools { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; margin: 8px 0; }
		#harvester .harvester-library-tools .harvester-field { margin: 0; }
		#harvester .harvester-library-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 8px 0; min-height: 44px; }
		#harvester .harvester-library-bar .harvester-check { margin: 0; }
		#harvester .harvester-chosen-bar { display: flex; flex-wrap: wrap; gap: 4px; }
		#harvester .harvester-chosen-bar button { margin: 0; }
		#harvester .harvester-library-view { display: flex; flex-wrap: wrap; gap: 4px; margin-left: auto; align-items: center; }
		#harvester .harvester-library-view select { margin: 0; }
		#harvester .harvester-segmented { display: inline-flex; }
		#harvester .harvester-segmented button { margin: 0; }
		#harvester .harvester-segmented button[aria-pressed="true"], #harvester .harvester-library-tools button[aria-pressed="true"] { background: var(--color-primary-element-light); color: var(--color-primary-element-light-text, var(--color-main-text)); }
		#harvester .harvester-tile { position: relative; border-radius: var(--border-radius-large, 8px); }
		#harvester .harvester-tile > input[type=checkbox] { position: absolute; top: 8px; left: 8px; z-index: 1; margin: 0; width: 24px; height: 24px; opacity: 0.6; }
		#harvester .harvester-tile:hover > input[type=checkbox], #harvester .harvester-tile > input[type=checkbox]:checked, #harvester .harvester-tile > input[type=checkbox]:focus-visible { opacity: 1; }
		#harvester .harvester-chosen { background: var(--color-primary-element-light); outline: 2px solid var(--color-primary-element); }
		#harvester .harvester-drop-target { outline: 2px dashed var(--color-primary-element); background: var(--color-primary-element-light); }
		#harvester .harvester-library-list li { flex-wrap: nowrap; }
		#harvester .harvester-library-list li > input[type=checkbox] { margin: 0; flex: none; }
		#harvester .harvester-row-thumb, #harvester .harvester-row-icon { width: 32px; height: 32px; flex: none; object-fit: cover; border-radius: var(--border-radius); text-align: center; line-height: 32px; }
		#harvester .harvester-row-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; justify-content: flex-start; }
		#harvester .harvester-row-size { flex: none; min-width: 64px; text-align: right; }
		#harvester .harvester-row-date { flex: none; }
		@media (max-width: 600px) { #harvester .harvester-row-date { display: none; } #harvester .harvester-library-list li { flex-wrap: wrap; } }
		#harvester .harvester-viewer-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
		#harvester .harvester-viewer-head h3 { margin: 0; overflow-wrap: anywhere; }
		#harvester .harvester-viewer-stage { display: flex; align-items: center; gap: 4px; }
		#harvester .harvester-viewer-stage .harvester-viewer-content { flex: 1 1 auto; min-width: 0; }
		#harvester .harvester-viewer-step { flex: none; font-size: 28px; min-width: 44px; min-height: 64px; margin: 0; }
		#harvester .harvester-details-list { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 8px 0; }
		#harvester .harvester-details-list dt { font-weight: bold; }
		#harvester .harvester-details-list dd { margin: 0; overflow-wrap: anywhere; min-width: 0; }
		#harvester .harvester-details-list dd button { margin: 0; padding: 0 4px; min-height: 0; }
		#harvester .harvester-chip-remove { border: none; min-height: 0; padding: 2px 8px; cursor: pointer; }
		#harvester .harvester-chip-remove[aria-pressed="true"] { text-decoration: line-through; background: color-mix(in srgb, var(--color-error) 15%, transparent); }
		#harvester .harvester-library.harvester-dropping { outline: 2px dashed var(--color-primary-element); outline-offset: 4px; }
		#harvester .harvester-recovery-key { display: inline-block; padding: 8px 12px; font-size: 1.2em; letter-spacing: 0.05em; user-select: all; background: var(--color-background-dark); border-radius: var(--border-radius); }
		#harvester .harvester-moves { margin: 12px 0; }
		#harvester .harvester-move-moving { background: var(--color-primary-element-light); color: var(--color-primary-element-light-text, var(--color-main-text)); }
		#harvester .harvester-move-moved { background: color-mix(in srgb, var(--color-success) 15%, transparent); color: var(--color-success-text, var(--color-main-text)); }
		#harvester .harvester-move-failed { background: color-mix(in srgb, var(--color-error) 15%, transparent); color: var(--color-error-text, var(--color-main-text)); }
		#harvester .harvester-viewer { width: min(1100px, calc(100vw - 32px)); max-width: none; }
		#harvester .harvester-viewer img, #harvester .harvester-viewer video { max-width: 100%; max-height: 70vh; display: block; margin: 0 auto; }
		#harvester .harvester-viewer audio { width: 100%; }
		#harvester .harvester-viewer iframe { width: 100%; height: 70vh; border: 0; }
		#harvester .harvester-viewer .harvester-text-file { max-height: 70vh; overflow: auto; white-space: pre-wrap; }
		#harvester .harvester-value { background: var(--color-primary-element-light); border-radius: 4px; padding: 0 4px; margin-inline-end: 4px; font-family: var(--font-face-monospace, monospace); }
	`))

	document.addEventListener('DOMContentLoaded', async () => {
		const root = el('div', { id: 'harvester' })
		// AppAPI's page is an empty <div id="content"> inside Nextcloud's <main id="content">: with
		// Nextcloud's styles for #content it is a fixed box over the page, and anything next to it
		// is squeezed and covered. Harvester takes its place as the page's content area.
		const placeholder = document.querySelector('#content #content')
		if (placeholder) placeholder.replaceWith(root)
		else (document.querySelector('#content') || document.body).append(root)
		root.replaceChildren(el('p', { class: 'harvester-loading', role: 'status' }, el('span', { class: 'icon-loading-small', 'aria-hidden': 'true' }), t('Loading…')))
		let moves = []
		try {
			;[sources, presets, moves] = await Promise.all([api('GET', '/sources'), api('GET', '/presets'),
				api('GET', '/library/moves').catch(() => [])])
		} catch (e) {
			// Without the sources no form can be drawn: say why instead of an empty page.
			root.replaceChildren(el('p', { class: 'harvester-error', role: 'alert', text: `Harvester: ${e.message}` }))
			return
		}
		// Opened by Files' action Move to the private library: the library, with the move it
		// proposed. AppAPI's redirect may come with ?fileIds= (the page's own address loses it) or
		// without, so a move proposed in the last 15 minutes and not started opens it too (a
		// reload as well), unless the bookmarklet sent an address.
		const proposed = Array.isArray(moves) && moves.some((move) => !move.started && move.age < 900) && !new URLSearchParams(location.search).has('fetch')
		if (proposed || new URLSearchParams(location.search).has('fileIds')) {
			const rest = new URLSearchParams(location.search)
			rest.delete('fileIds')
			history.replaceState(history.state, '', `${location.pathname}${rest.toString() ? `?${rest}` : ''}${location.hash}`)
			renderLibrary(root)
			return
		}
		// Opened by the bookmarklet: the address is asked about once, and the page's own address
		// loses it (a reload shows the jobs).
		const sent = new URLSearchParams(location.search).get('fetch')
		if (sent) {
			const rest = new URLSearchParams(location.search)
			rest.delete('fetch')
			history.replaceState(history.state, '', `${location.pathname}${rest.toString() ? `?${rest}` : ''}${location.hash}`)
			try {
				await renderSend(root, sent)
			} catch (e) {
				root.replaceChildren(el('p', { class: 'harvester-error', role: 'alert', text: `Harvester: ${e.message}` }))
			}
			return
		}
		show(root)
	})
})()
