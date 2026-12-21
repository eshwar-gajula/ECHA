param([Parameter(Mandatory=$true)][string]$Title)
$ErrorActionPreference = 'Stop'
if ($Title -cnotmatch '\AECHA UIA fixture [a-f0-9]{32}\z') { throw 'INVALID_FIXTURE_TITLE' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = [Windows.Forms.Form]::new()
$form.Text = $Title; $form.Width = 420; $form.Height = 230; $form.TopMost = $true
$check = [Windows.Forms.CheckBox]::new()
$check.Text = 'ECHA fixture checkbox'; $check.Name = 'EchaFixtureCheck'; $check.Top = 20; $check.Left = 20; $check.Width = 250
$radio1 = [Windows.Forms.RadioButton]::new()
$radio1.Text = 'ECHA fixture first'; $radio1.Name = 'EchaFixtureFirst'; $radio1.Top = 60; $radio1.Left = 20; $radio1.Width = 250; $radio1.Checked = $true
$radio2 = [Windows.Forms.RadioButton]::new()
$radio2.Text = 'ECHA fixture second'; $radio2.Name = 'EchaFixtureSecond'; $radio2.Top = 90; $radio2.Left = 20; $radio2.Width = 250
$form.Controls.AddRange([Windows.Forms.Control[]]@($check, $radio1, $radio2))
$timer = [Windows.Forms.Timer]::new(); $timer.Interval = 60000
$timer.Add_Tick({ $timer.Stop(); $form.Close() }); $timer.Start()
$form.Add_Shown({ $form.Activate() })
try { [Windows.Forms.Application]::Run($form) } finally { $timer.Dispose(); $form.Dispose() }
