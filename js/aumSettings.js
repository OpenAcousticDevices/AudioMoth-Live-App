/****************************************************************************
 * gainControl.js
 * openacousticdevices.info
 * May 2024
 *****************************************************************************/

const electron = require('electron');

const nightMode = require('./js/standard/nightMode');

const audioMothUsbMicrophoneCmd = require('audiomoth-usb-microphone-cmd');

const paginationButtons = require('./js/paginationButtons');

const gainPagination = document.getElementById('gain-pagination');
const gainValues = [0, 1, 2, 3, 4];
const rangePagination = document.getElementById('range-pagination');
const rangeValues = [true, false];
const microphonePagination = document.getElementById('microphone-pagination');
const microphoneValues = [false, true];

const restoreButton = document.getElementById('restore-button');

let isSimulating = false;
let isReadingSettings = false;
let isReadingMicrophone = false;
let isRestoringSettings = false;
let pendingSettingsRead = false;
let pendingMicrophoneRead = false;
let pendingRestoreRead = false;
let microphoneReadInterval = null;
let allowControlFocus = false;

const focusableControls = document.querySelectorAll('a, button');

document.addEventListener('keydown', (event) => {

    allowControlFocus = event.key === 'Tab';

}, true);

document.addEventListener('mousedown', () => {

    allowControlFocus = false;

}, true);

focusableControls.forEach((control) => {

    control.addEventListener('mousedown', (event) => {

        event.preventDefault();

    });

    control.addEventListener('focus', () => {

        if (!allowControlFocus) {

            control.blur();
            return;

        }

        allowControlFocus = false;

    });

});

function updateSettings () {

    const gainValue = paginationButtons.getActiveValue(gainPagination, gainValues);
    const rangeValue = paginationButtons.getActiveValue(rangePagination, rangeValues);

    if (gainValue !== undefined && rangeValue !== undefined) {

        audioMothUsbMicrophoneCmd.update(gainValue, rangeValue, (result) => {

            console.log(result);

        });

    }

}

function clearUI () {

    paginationButtons.removeActiveButton(gainPagination);
    paginationButtons.removeActiveButton(rangePagination);

    document.activeElement.blur();

}

function disableUI () {

    clearUI();

    paginationButtons.disableAll(gainPagination);
    paginationButtons.disableAll(rangePagination);
    restoreButton.disabled = true;

}

function enableUI () {

    paginationButtons.enableAll(gainPagination);
    paginationButtons.enableAll(rangePagination);
    restoreButton.disabled = false;

}

function clearMicrophoneState () {

    paginationButtons.removeActiveButton(microphonePagination);

}

function disableMicrophoneUI () {

    clearMicrophoneState();
    paginationButtons.disableAll(microphonePagination);

}

function enableMicrophoneUI () {

    paginationButtons.enableAll(microphonePagination);

}

function parseMicrophoneEntry (line) {

    const lowerLine = line.toLowerCase();
    const hasInternalOption = /\bint(?:ernal)?\b/.test(lowerLine) || /\(int(?:ernal)?\)/.test(lowerLine);
    const hasExternalOption = /\bext(?:ernal)?\b/.test(lowerLine) || /\(ext(?:ernal)?\)/.test(lowerLine);

    if (!hasInternalOption) {

        return {
            success: false
        };

    }

    const isInternalActive = /\(int(?:ernal)?\)/.test(lowerLine);
    const isExternalActive = /\(ext(?:ernal)?\)/.test(lowerLine);

    if (isInternalActive === isExternalActive) {

        return {
            success: false
        };

    }

    return {
        success: true,
        hasExternalOption,
        isExternalActive
    };

}

function updateMicrophoneUIState (result) {

    if (result === null || isSimulating) {

        return;

    }

    const splitResult = result.split('\n');

    let hasExternalOption = false;
    let hasLegacyFirmware = false;
    let activeMicrophoneIndex;
    let parsedDeviceCount = 0;

    for (let i = 1; i < splitResult.length; i++) {

        const line = splitResult[i].trim();

        if (line === '') {

            continue;

        }

        if (line.includes('[WARNING]') || line.includes('[ERROR]')) {

            continue;

        }

        const entry = parseMicrophoneEntry(line);

        if (!entry.success) {

            if (/audiomoth/i.test(line) && line.includes(':')) {

                hasLegacyFirmware = true;

            }

            continue;

        }

        parsedDeviceCount += 1;
        hasExternalOption = hasExternalOption || entry.hasExternalOption;

        if (activeMicrophoneIndex === undefined) {

            activeMicrophoneIndex = entry.isExternalActive ? 1 : 0;

        } else if (activeMicrophoneIndex !== (entry.isExternalActive ? 1 : 0)) {

            activeMicrophoneIndex = -1;

        }

    }

    if (hasLegacyFirmware || !hasExternalOption || parsedDeviceCount === 0) {

        clearMicrophoneState();
        disableMicrophoneUI();
        return;

    }

    enableMicrophoneUI();

    if (activeMicrophoneIndex === undefined || activeMicrophoneIndex === -1) {

        clearMicrophoneState();
        return;

    }

    paginationButtons.selectActiveButton(microphonePagination, activeMicrophoneIndex);

}

function processQueue () {

    if (isReadingSettings || isReadingMicrophone || isRestoringSettings) {

        return;

    }

    if (pendingRestoreRead) {

        console.log('Restoring settings....');

        pendingRestoreRead = false;
        isRestoringSettings = true;

        audioMothUsbMicrophoneCmd.restore((result) => {

            isRestoringSettings = false;

            if (result === null) {

                processQueue();
                return;

            }

            audioMothUsbMicrophoneCmd.setMicrophone(true, () => {

                readSettings();

            });

        });

        return;

    }

    if (isReadingSettings || isReadingMicrophone) {

        return;

    }

    if (pendingSettingsRead) {

        console.log('Reading settings....');

        pendingSettingsRead = false;
        isReadingSettings = true;

        audioMothUsbMicrophoneCmd.read((result) => {

            isReadingSettings = false;

            enableUI();

            if (result === null || isSimulating) {

                disableUI();
                processQueue();
                return;

            }

            const splitResult = result.split('\n');

            // Check if single or multiple devices are connected

            if (splitResult.length === 3) {

                // Check for an error or warning

                if (splitResult[1].includes('[WARNING]') || splitResult[1].includes('[ERROR]')) {

                    disableUI();
                    processQueue();
                    return;

                }

                // If a single device is connected, update the UI to show its settings

                const deviceSettings = parseListEntry(splitResult[1]);

                if (deviceSettings.success) {

                    updateUI(deviceSettings);

                } else {

                    disableUI();

                }

            } else {

                // If multiple devices are connected, check to see if their settings are all the same

                let currentSettings;
                let success = false;

                for (let i = 1; i < splitResult.length - 1; i++) {

                    if (splitResult[i].includes('[WARNING]') || splitResult[i].includes('[ERROR]')) {

                        continue;

                    }

                    const deviceSettings = parseListEntry(splitResult[i]);

                    if (!deviceSettings.success) {

                        continue;

                    }

                    success = true;

                    if (currentSettings === undefined) {

                        currentSettings = deviceSettings;

                    } else {

                        if (currentSettings.gain !== deviceSettings.gain || currentSettings.lgr !== deviceSettings.lgr) {

                            // If the settings differ between devices, clear the UI

                            console.log('Device settings differ');

                            clearUI();
                            processQueue();
                            return;

                        }

                    }

                }

                if (!success) {

                    // If all devices failed

                    disableUI();
                    processQueue();
                    return;

                }

                if (currentSettings) {

                    // If the settings are the same on all devices, set the UI to reflect that

                    updateUI(currentSettings);

                }

            }

            processQueue();

        });

        return;

    }

    if (pendingMicrophoneRead) {

        pendingMicrophoneRead = false;

        if (isSimulating || document.visibilityState !== 'visible') {

            processQueue();
            return;

        }

        isReadingMicrophone = true;

        audioMothUsbMicrophoneCmd.microphone((result) => {

            isReadingMicrophone = false;
            updateMicrophoneUIState(result);
            processQueue();

        });

    }

}

function readMicrophoneSettings () {

    if (isSimulating || document.visibilityState !== 'visible') {

        return;

    }

    pendingMicrophoneRead = true;
    processQueue();

}

function updateMicrophoneSelection (index) {

    const microphoneValue = microphoneValues[index];

    if (microphoneValue === undefined) {

        return;

    }

    // Stop the readMicrophoneSettings loop
    if (microphoneReadInterval !== null) {

        clearInterval(microphoneReadInterval);
        microphoneReadInterval = null;

    }

    audioMothUsbMicrophoneCmd.setMicrophone(microphoneValue, (result) => {

        console.log(result);

        if (index === 0 || index === 1) {

            paginationButtons.selectActiveButton(microphonePagination, index);

        } else {

            clearMicrophoneState();

        }

        microphoneReadInterval = setInterval(readMicrophoneSettings, 500);

    });

}

paginationButtons.initButtons(gainPagination, updateSettings);
paginationButtons.initButtons(rangePagination, updateSettings);
paginationButtons.initButtons(microphonePagination, updateMicrophoneSelection);

restoreButton.addEventListener('click', () => {

    pendingRestoreRead = true;
    processQueue();

});

function parseListEntry (line) {

    const gainRegex = / gain (0|1|2|3|4)\b/;
    const gainRegexResult = gainRegex.exec(line);

    if (!gainRegexResult) {

        return {
            success: false
        };

    }

    const gain = parseInt(gainRegexResult[1]);

    const lgrRegex = / lgr\b/;
    const lgrRegexResult = lgrRegex.exec(line);

    let lgr = false;

    if (lgrRegexResult) {

        lgr = true;

    }

    return {
        success: true,
        gain,
        lgr
    };

}

function updateUI (settings) {

    paginationButtons.selectActiveButton(gainPagination, settings.gain);
    paginationButtons.selectActiveButton(rangePagination, settings.lgr ? 0 : 1);

}

function readSettings () {

    if (isSimulating) {

        return;

    }

    pendingSettingsRead = true;
    processQueue();

}

electron.ipcRenderer.on('night-mode', (e, nm) => {

    if (nm !== undefined) {

        nightMode.setNightMode(nm);

    } else {

        nightMode.toggle();

    }

});

electron.ipcRenderer.on('poll-night-mode', () => {

    electron.ipcRenderer.send('night-mode-poll-reply', nightMode.isEnabled());

});

electron.ipcRenderer.on('get-settings', () => {

    readSettings();
    readMicrophoneSettings();

});

electron.ipcRenderer.on('is-simulating', (e, is) => {

    isSimulating = is;

    if (isSimulating) {

        disableUI();
        disableMicrophoneUI();
        return;

    }

    readSettings();
    readMicrophoneSettings();

});

document.addEventListener('visibilitychange', () => {

    if (document.visibilityState === 'visible') {

        document.activeElement.blur();
        readMicrophoneSettings();

    }

});

microphoneReadInterval = setInterval(readMicrophoneSettings, 500);

readSettings();
readMicrophoneSettings();
