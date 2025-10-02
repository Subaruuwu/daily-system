import { App, ExtraButtonComponent, Modal, Plugin, PluginSettingTab, Setting, TFile, normalizePath, parseYaml } from 'obsidian';

interface MyPluginSettings {
	mySetting: string;
	profilePhotoPath: string | null;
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
	mySetting: 'default',
	profilePhotoPath: null
};

const DAILY_FOLDER = 'daily system';
const DAILY_FILE = 'daily.md';
const TOTAL_ACTIVITY_CELLS = 30;
const TAB_IDS = ['main', 'прогресс', 'daily', 'new tasks', 'settings'];
const PROFILE_PHOTO_FOLDER = `${DAILY_FOLDER}/photo`;
const PROFILE_PHOTO_BASENAME = 'profile';
const SUPPORTED_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];

export default class MyPlugin extends Plugin {
	settings: MyPluginSettings;
	private dailyDataFile: TFile | null = null;

	async onload() {
		await this.loadSettings();
		this.dailyDataFile = await this.ensureDailyDataFile();

		const ribbonIconEl = this.addRibbonIcon('dice', 'Daily system', async (_evt: MouseEvent) => {
			const data = await this.readDailyData();
			new DailySystemModal(this.app, this, data).open();
		});
		ribbonIconEl.addClass('daily-system-ribbon-icon');

		this.addCommand({
			id: 'daily-system-open',
			name: 'Open Daily system',
			callback: async () => {
				const data = await this.readDailyData();
				new DailySystemModal(this.app, this, data).open();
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

	private async ensureProfilePhotoFolder(): Promise<void> {
		const folderPath = normalizePath(PROFILE_PHOTO_FOLDER);
		const adapter = this.app.vault.adapter;
		if (!(await adapter.exists(folderPath))) {
			await adapter.mkdir(folderPath);
		}
	}

	async storeProfilePhoto(data: ArrayBuffer, originalName: string): Promise<string> {
		await this.ensureProfilePhotoFolder();

		const extension = normalizeImageExtension(originalName);
		const filePath = normalizePath(`${PROFILE_PHOTO_FOLDER}/${PROFILE_PHOTO_BASENAME}.${extension}`);
		const previousPath = this.settings.profilePhotoPath;
		await this.app.vault.adapter.writeBinary(filePath, data);

		if (previousPath && previousPath !== filePath && await this.app.vault.adapter.exists(previousPath)) {
			await this.app.vault.adapter.remove(previousPath);
		}

		this.settings.profilePhotoPath = filePath;
		await this.saveSettings();

		return filePath;
	}

	async deleteProfilePhoto(): Promise<void> {
		const currentPath = this.settings.profilePhotoPath;
		if (!currentPath) {
			return;
		}

		const adapter = this.app.vault.adapter;
		if (await adapter.exists(currentPath)) {
			await adapter.remove(currentPath);
		}

		this.settings.profilePhotoPath = null;
		await this.saveSettings();
	}

	getProfilePhotoFile(): TFile | null {
		const path = this.settings.profilePhotoPath;
		if (!path) {
			return null;
		}

		const file = this.app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? file : null;
	}

	getProfilePhotoResourcePath(): string | null {
		const file = this.getProfilePhotoFile();
		if (!file) {
			return null;
		}

		return this.app.vault.getResourcePath(file);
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

	constructor(app: App, private readonly plugin: MyPlugin, private readonly data: DailyData) {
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
		const profilePhotoSrc = this.plugin.getProfilePhotoResourcePath();
		if (profilePhotoSrc) {
			profileBlock.addClass('has-image');
			profileBlock.createEl('img', { cls: 'profile-photo-image', attr: { src: profilePhotoSrc, alt: 'Profile photo' } });
		} else {
			profileBlock.setText('Profile photo');
		}

		const rightBlock = topRow.createDiv({ cls: 'daily-system-main-right' });
		rightBlock.createEl('h3', { text: 'Progress' });

		const progressBars = rightBlock.createDiv({ cls: 'progress-bars' });
		this.renderProgressBar(progressBars, 'Green focus', this.data.progress.green, 'green');
		this.renderProgressBar(progressBars, 'Blue focus', this.data.progress.blue, 'blue');
		this.renderProgressBar(progressBars, 'Red focus', this.data.progress.red, 'red');

		rightBlock.createEl('h3', { text: 'Activity' });
		const gridContainer = rightBlock.createDiv({ cls: 'activity-grid' });
		this.renderActivityGrid(gridContainer, this.data.activity);

		const bottomRow = layout.createDiv({ cls: 'progress-chart' });
		bottomRow.setText('Progress chart placeholder');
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

		const photoSetting = new Setting(containerEl)
			.setName('Profile photo')
			.setDesc('Choose an image to display on the main tab.');

		const statusEl = photoSetting.controlEl.createSpan({ cls: 'daily-system-photo-status' });
		const fileInput = photoSetting.controlEl.createEl('input', { attr: { type: 'file' } }) as HTMLInputElement;
		fileInput.accept = 'image/*';
		let removeButton: ExtraButtonComponent | null = null;

		const updatePhotoStatus = () => {
			const path = this.plugin.settings.profilePhotoPath;
			if (path) {
				statusEl.setText(`Current photo: ${getFileNameFromPath(path)}`);
				removeButton?.setDisabled(false);
			} else {
				statusEl.setText('No photo selected');
				removeButton?.setDisabled(true);
			}
		};

		fileInput.addEventListener('change', async () => {
			const { files } = fileInput;
			if (!files || files.length === 0) {
				return;
			}

			const file = files[0];
			if (!file) {
				return;
			}

			try {
				const data = await file.arrayBuffer();
				await this.plugin.storeProfilePhoto(data, file.name);
				fileInput.value = '';
				updatePhotoStatus();
			} catch (error) {
				console.error('Failed to import profile photo', error);
			}
		});

		photoSetting.addExtraButton((component) => {
			removeButton = component;
			component
				.setIcon('trash-2')
				.setTooltip('Remove photo')
				.onClick(async () => {
					await this.plugin.deleteProfilePhoto();
					fileInput.value = '';
					updatePhotoStatus();
				});
			component.setDisabled(!this.plugin.settings.profilePhotoPath);
		});

		updatePhotoStatus();
	}
}

function normalizeImageExtension(fileName: string): string {
	const match = /\.([a-z0-9]+)$/i.exec(fileName);
	const extension = match ? match[1].toLowerCase() : '';
	if (SUPPORTED_IMAGE_EXTENSIONS.includes(extension)) {
		return extension;
	}
	return 'png';
}

function getFileNameFromPath(path: string): string {
	const parts = path.split('/');
	return parts[parts.length - 1] ?? path;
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
