// The icon next to the clock, and notifications. Node.js can't do either, so on Windows a small
// PowerShell script does. They talk through its input and output, one line for each message.
// Macs only get the notifications.
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const readline = require('node:readline');
const { isSea } = require('node:sea');

const SUPPORTED = process.platform === 'win32';

// Has no double quotes, because it's passed as an argument.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
function Send($text) { [Console]::Out.WriteLine($text); [Console]::Out.Flush() }

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:RIPFLOW_ICON)
$tray.Text = 'Ripflow'
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$menu.Items.Add('Open Ripflow').add_Click({ Send 'open' })
$menu.Items.Add('Open downloads folder').add_Click({ Send 'folder' })
$menu.Items.Add('-') | Out-Null
$menu.Items.Add('Quit').add_Click({ Send 'quit' })
$tray.ContextMenuStrip = $menu
$tray.add_MouseClick({ if ($_.Button -eq 'Left') { Send 'open' } })
$tray.add_BalloonTipClicked({ Send 'open' })

function Show-Window {
    $class = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
    foreach ($window in [System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', $class)) {
        if ($window.Current.Name -notmatch '^(\d+% )?Ripflow$') { continue }
        $pattern = $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
        # Windows doesn't let a program take the focus for another one, but restoring a window does
        $state = $pattern.Current.WindowVisualState
        if ($state -eq 'Minimized') { $state = 'Normal' }
        else { $pattern.SetWindowVisualState('Minimized'); Start-Sleep -Milliseconds 100 }
        $pattern.SetWindowVisualState($state)
        return $true
    }
    return $false
}

$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$script:line = $reader.ReadLineAsync()
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 150
$timer.add_Tick({
    while ($script:line.IsCompleted) {
        $text = $script:line.Result
        if ($null -eq $text) { $timer.Stop(); [System.Windows.Forms.Application]::Exit(); return }
        try {
            $message = $text | ConvertFrom-Json
            switch ($message.type) {
                'tip' { $tray.Text = $message.text }
                'notify' { $tray.ShowBalloonTip(5000, $message.title, $message.text, 'None') }
                'focus' {
                    $shown = $false
                    try { $shown = Show-Window } catch { }
                    if (-not $shown) { Send 'window' }
                }
            }
        } catch { }
        $script:line = $reader.ReadLineAsync()
    }
})
$timer.Start()
$tray.Visible = $true
Send 'ready'
try { [System.Windows.Forms.Application]::Run() } finally { $tray.Visible = $false; $tray.Dispose() }
`;

// Emits 'open', 'folder' and 'quit' when they are chosen, and 'window' if there was none to focus.
class Tray extends EventEmitter {
    #child = null;

    ready = false;

    get canNotify() {
        return this.ready || process.platform === 'darwin';
    }

    start() {
        if (!SUPPORTED) return;
        const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
        this.#child = spawn(shell, ['-NoProfile', '-NoLogo', '-Sta', '-Command', SCRIPT], {
            stdio: ['pipe', 'pipe', 'ignore'],
            windowsHide: true,
            env: { ...process.env, RIPFLOW_ICON: isSea() ? process.execPath : path.join(__dirname, '../ui/icon.ico') },
        });
        const stopped = () => {
            this.ready = false;
            this.emit('change');
        };
        this.#child.on('error', stopped);
        this.#child.on('close', stopped);
        this.#child.stdin.on('error', () => {});
        readline.createInterface({ input: this.#child.stdout }).on('line', (line) => {
            if (line === 'ready') {
                this.ready = true;
                this.emit('change');
            } else if (['open', 'folder', 'quit', 'window'].includes(line)) this.emit(line);
        });
    }

    #send(message) {
        // PowerShell reads its input as UTF-8, but escaping everything else is always safe.
        const text = JSON.stringify(message).replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
        if (this.ready) this.#child.stdin.write(`${text}\n`);
    }

    notify(title, text) {
        if (process.platform === 'darwin') {
            const script = 'on run argv\ndisplay notification (item 2 of argv) with title "Ripflow" subtitle (item 1 of argv)\nend run';
            // The text of a notification must never be taken for an option.
            spawn('/usr/bin/osascript', ['-e', script, '--', title, text], { stdio: 'ignore' }).on('error', () => {});
            return;
        }
        this.#send({ type: 'notify', title: title.slice(0, 60), text: text.slice(0, 200) });
    }

    // Windows allows 63 characters here.
    tip(text) {
        this.#send({ type: 'tip', text: text.slice(0, 63) });
    }

    // Brings the window that is already open to the front.
    focus() {
        this.#send({ type: 'focus' });
    }

    stop() {
        this.#child?.stdin.end();
    }
}

module.exports = { Tray };
