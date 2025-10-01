import { App, Modal, Plugin, PluginSettingTab, Setting, TFile, normalizePath, parseYaml } from 'obsidian';

interface MyPluginSettings {
	mySetting: string;
}

interface DailyProgressValues {
	green: number;
	blue: number;
	red: number;
}

interface DailyData {
	progress: DailyProgressValues;
	activity: string[];
}

const DEFAULT_SETTINGS: MyPluginSettings = {
	mySetting: 'default'
};

const DAILY_FOLDER = 'daily system';
const DAILY_FILE = 'daily.md';
const TOTAL_ACTIVITY_CELLS = 30;
const TAB_IDS = ['main', 'прогресс', 'daily', 'new tasks', 'settings'];

export default class MyPlugin extends Plugin {
	settings: MyPluginSettings;
	private dailyDataFile: TFile | null = null;

	async onload() {
		await this.loadSettings();
		this.dailyDataFile = await this.ensureDailyDataFile();

		const ribbonIconEl = this.addRibbonIcon('dice', 'Daily system', async (_evt: MouseEvent) => {
			const data = await this.readDailyData();
			new DailySystemModal(this.app, data).open();
		});
		ribbonIconEl.addClass('daily-system-ribbon-icon');

		this.addCommand({
			id: 'daily-system-open',
			name: 'Open Daily system',
			callback: async () => {
				const data = await this.readDailyData();
				new DailySystemModal(this.app, data).open();
			}
		});

		this.addSettingTab(new SampleSettingTab(this.app, this));
	}

	onunload() {}

	private async ensureDailyDataFile(): Promise<TFile> {
		const folderPath = normalizePath(DAILY_FOLDER);
		const filePath = normalizePath(`${DAILY_FOLDER}/${DAILY_FILE}`);
		const adapter = this.app.vault.adapter;

		if (!(await adapter.exists(folderPath))) {
			await adapter.mkdir(folderPath);
		}

		if (await adapter.exists(filePath)) {
			const existing = this.app.vault.getAbstractFileByPath(filePath);
			if (existing instanceof TFile) {
				return existing;
			}
		} else {
			const defaultData = buildDefaultDailyData();
			const content = buildDailyFileContent(defaultData);
			return await this.app.vault.create(filePath, content);
		}

		throw new Error('Failed to access daily data file.');
	}

	private async readDailyData(): Promise<DailyData> {
		const file = this.dailyDataFile ?? await this.ensureDailyDataFile();
		const content = await this.app.vault.read(file);
		const parsed = parseDailyData(content);

		if (parsed) {
			return parsed;
		}

		const fallback = buildDefaultDailyData();
		await this.app.vault.modify(file, buildDailyFileContent(fallback));
		return fallback;
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class DailySystemModal extends Modal {
	private activeTab: string = TAB_IDS[0];
	private contentContainer: HTMLElement | null = null;

	constructor(app: App, private readonly data: DailyData) {
		super(app);
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		this.containerEl.addClass('daily-system-modal');
		this.contentEl.addClass('daily-system-modal-content');

		const tabBar = contentEl.createDiv({ cls: 'daily-system-tabs' });

		TAB_IDS.forEach((tabId) => {
			const tabEl = tabBar.createEl('button', {
				cls: 'daily-system-tab',
				text: tabId
			});
			tabEl.setAttr('type', 'button');
			tabEl.addEventListener('click', () => this.setActiveTab(tabId));
		});

		this.contentContainer = contentEl.createDiv({ cls: 'daily-system-tab-content' });
		this.setActiveTab(this.activeTab);
	}

	onClose() {
		this.containerEl.removeClass('daily-system-modal');
	}

	private setActiveTab(tabId: string) {
		this.activeTab = tabId;

		if (!this.contentContainer) {
			return;
		}

		const tabButtons = this.contentEl.querySelectorAll<HTMLButtonElement>('.daily-system-tab');
		tabButtons.forEach((button) => {
			if (button.innerText === tabId) {
				button.classList.add('is-active');
			} else {
				button.classList.remove('is-active');
			}
		});

		this.renderTabContent(tabId);
	}

	private renderTabContent(tabId: string) {
		if (!this.contentContainer) {
			return;
		}

		this.contentContainer.empty();

		if (tabId === 'main') {
			this.renderMainTab();
			return;
		}

		const placeholder = this.contentContainer.createDiv({ cls: 'daily-system-placeholder' });
		placeholder.setText('Раздел находится в разработке.');
	}

	private renderMainTab() {
		if (!this.contentContainer) {
			return;
		}

		const layout = this.contentContainer.createDiv({ cls: 'daily-system-main' });
		const topRow = layout.createDiv({ cls: 'daily-system-main-top' });

		const profileBlock = topRow.createDiv({ cls: 'profile-photo' });
		profileBlock.setText('Фото профиля');

		const rightBlock = topRow.createDiv({ cls: 'daily-system-main-right' });
		rightBlock.createEl('h3', { text: 'Прогресс' });

		const progressBars = rightBlock.createDiv({ cls: 'progress-bars' });
		this.renderProgressBar(progressBars, 'Green focus', this.data.progress.green, 'green');
		this.renderProgressBar(progressBars, 'Blue focus', this.data.progress.blue, 'blue');
		this.renderProgressBar(progressBars, 'Red focus', this.data.progress.red, 'red');

		rightBlock.createEl('h3', { text: 'Активность' });
		const gridContainer = rightBlock.createDiv({ cls: 'activity-grid' });
		this.renderActivityGrid(gridContainer, this.data.activity);

		const bottomRow = layout.createDiv({ cls: 'progress-chart' });
		bottomRow.setText('График ежедневного прогресса');
	}

	private renderProgressBar(container: HTMLElement, label: string, value: number, color: 'green' | 'blue' | 'red') {
		const wrapper = container.createDiv({ cls: 'progress-bar' });
		wrapper.createSpan({ cls: 'progress-bar-label', text: label });

		const bar = wrapper.createDiv({ cls: ['progress-bar-track', `progress-bar-${color}`].join(' ') });
		bar.setAttr('role', 'progressbar');
		bar.setAttr('aria-valuemin', '0');
		bar.setAttr('aria-valuemax', '100');

		const clamped = clampPercent(value);
		bar.setAttr('aria-valuenow', String(Math.round(clamped)));

		const fill = bar.createDiv({ cls: 'progress-bar-fill' });
		fill.style.width = `${clamped}%`;
		fill.setText(`${Math.round(clamped)}%`);
	}

	private renderActivityGrid(container: HTMLElement, activeDates: string[]) {
		const normalizedDates = activeDates
			.map(normalizeDateString)
			.filter((value) => value.length > 0);
		const activeSet = new Set(normalizedDates);
		const today = new Date();

		for (let index = 0; index < TOTAL_ACTIVITY_CELLS; index++) {
			const date = new Date(today);
			const offset = TOTAL_ACTIVITY_CELLS - 1 - index;
			date.setDate(today.getDate() - offset);
			const iso = formatDateToISO(date);

			const cell = container.createDiv({ cls: 'activity-cell' });
			cell.setAttr('data-date', iso);
			if (activeSet.has(iso)) {
				cell.addClass('active');
			}
		}
	}
}

class SampleSettingTab extends PluginSettingTab {
	plugin: MyPlugin;

	constructor(app: App, plugin: MyPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Setting #1')
			.setDesc("It's a secret")
			.addText(text => text
				.setPlaceholder('Enter your secret')
				.setValue(this.plugin.settings.mySetting)
				.onChange(async (value) => {
					this.plugin.settings.mySetting = value;
					await this.plugin.saveSettings();
				}));
	}
}

function parseDailyData(content: string): DailyData | null {
	const frontMatter = extractFrontMatter(content);
	if (!frontMatter) {
		return null;
	}

	const progress = frontMatter.progress as Partial<DailyProgressValues> | undefined;
	const rawActivity = Array.isArray(frontMatter.activity) ? frontMatter.activity : [];

	return {
		progress: {
			green: clampPercent(progress?.green ?? 0),
			blue: clampPercent(progress?.blue ?? 0),
			red: clampPercent(progress?.red ?? 0)
		},
		activity: rawActivity
			.map(value => typeof value === 'string' ? value : '')
			.filter(Boolean)
			.map(normalizeDateString)
			.filter((value) => value.length > 0)
	};
}

function buildDefaultDailyData(): DailyData {
	const defaultActivity = generateRecentDates(10);
	return {
		progress: {
			green: 60,
			blue: 45,
			red: 30
		},
		activity: defaultActivity
	};
}

function buildDailyFileContent(data: DailyData): string {
	const activityEntries = data.activity.length ? data.activity : generateRecentDates(1);
	const activityLines = activityEntries.map(date => `  - ${date}`).join('\n');
	return `---\nprogress:\n  green: ${Math.round(clampPercent(data.progress.green))}\n  blue: ${Math.round(clampPercent(data.progress.blue))}\n  red: ${Math.round(clampPercent(data.progress.red))}\nactivity:\n${activityLines}\n---\n# Daily system data\n\nОбновите значения прогресса и активностей по необходимости.\n`;
}

function extractFrontMatter(content: string): Record<string, unknown> | null {
	const match = /^---\n([\s\S]+?)\n---/m.exec(content);
	if (!match) {
		return null;
	}

	try {
		return parseYaml(match[1]) as Record<string, unknown>;
	} catch (_err) {
		return null;
	}
}

function clampPercent(value: unknown): number {
	const num = typeof value === 'number' ? value : Number(value);
	if (Number.isFinite(num)) {
		return Math.min(100, Math.max(0, num));
	}
	return 0;
}

function normalizeDateString(value: string): string {
	if (!value) {
		return '';
	}

	const date = new Date(value);
	if (Number.isNaN(date.getTime())) {
		return '';
	}

	return formatDateToISO(date);
}

function formatDateToISO(date: Date): string {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

function generateRecentDates(count: number): string[] {
	const today = new Date();
	const dates: string[] = [];
	for (let i = 0; i < count; i++) {
		const date = new Date(today);
		date.setDate(today.getDate() - i);
		dates.push(formatDateToISO(date));
	}
	return dates;
}
