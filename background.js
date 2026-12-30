const CONTEXT_MENU_ID = 'timeshift-convert';
const BADGE_COLOR = '#b26a00';
const BADGE_SECONDS = 30;

chrome.runtime.onInstalled.addListener(createContextMenu);
chrome.runtime.onStartup.addListener(createContextMenu);
chrome.contextMenus.onClicked.addListener(handleContextMenuClick);

function createContextMenu() {
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
            id: CONTEXT_MENU_ID,
            title: 'Convert \u201C%s\u201D with TimeShift',
            contexts: ['selection'],
            documentUrlPatterns: ['http://*/*', 'https://*/*']
        });
    });
}

async function handleContextMenuClick(info) {
    if (info.menuItemId !== CONTEXT_MENU_ID || !info.selectionText) return;

    await chrome.storage.local.set({
        selectedText: info.selectionText,
        fromContextMenu: true,
        timestamp: Date.now()
    });

    try {
        await chrome.action.openPopup();
    } catch {
        // Chrome would not open the popup by itself, so point at the toolbar icon instead.
        await showBadge();
    }
}

async function showBadge() {
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), BADGE_SECONDS * 1000);
}
