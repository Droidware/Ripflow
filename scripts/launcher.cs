// The Windows Ripflow.exe: has the whole app inside, unpacks it the first time and starts it.
// This keeps Ripflow a single file, and lets older versions update to it.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Ripflow")]
[assembly: AssemblyProduct("Ripflow")]
[assembly: AssemblyCompany("Androidy")]
[assembly: AssemblyFileVersion("@VERSION@.0")]

static class Launcher
{
    const string Version = "@VERSION@";

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (Array.IndexOf(args, "--check") >= 0)
            {
                using (var zip = OpenApp())
                    if (zip.GetEntry("Ripflow.exe") == null) return 1;
                Console.WriteLine("ripflow " + Version + " ok");
                return 0;
            }

            string self = Assembly.GetExecutingAssembly().Location;
            string target = Path.Combine(Path.GetDirectoryName(self), "app", Version);
            // Starting twice at once must not unpack twice.
            using (var mutex = new Mutex(false, "Ripflow-" + target.ToLowerInvariant().GetHashCode()))
            {
                try { mutex.WaitOne(); } catch (AbandonedMutexException) { }
                if (!File.Exists(Path.Combine(target, "Ripflow.exe"))) Unpack(target);
                mutex.ReleaseMutex();
            }

            var info = new ProcessStartInfo(Path.Combine(target, "Ripflow.exe"), Quote(args));
            info.UseShellExecute = false;
            info.WorkingDirectory = Path.GetDirectoryName(self);
            info.EnvironmentVariables["RIPFLOW_EXE"] = self;
            Process.Start(info);
            return 0;
        }
        catch (Exception error)
        {
            if (Array.IndexOf(args, "--check") < 0)
                MessageBox.Show("Ripflow could not start.\n\n" + error.Message, "Ripflow", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static ZipArchive OpenApp()
    {
        return new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"), ZipArchiveMode.Read);
    }

    static string Quote(string[] args)
    {
        return string.Join(" ", Array.ConvertAll(args, arg => "\"" + arg.Replace("\"", "\\\"") + "\""));
    }

    // Shows a small window meanwhile, because this takes a few seconds.
    static void Unpack(string target)
    {
        Application.EnableVisualStyles();
        var form = new Form
        {
            Text = "Ripflow", ClientSize = new Size(340, 96), FormBorderStyle = FormBorderStyle.FixedDialog, ControlBox = false,
            StartPosition = FormStartPosition.CenterScreen, BackColor = Color.FromArgb(18, 20, 23), ForeColor = Color.White,
            Font = new Font("Segoe UI", 10), Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location),
        };
        var bar = new ProgressBar { Left = 24, Top = 56, Width = 292, Height = 8, Maximum = 1000 };
        form.Controls.Add(new Label { Text = "Getting Ripflow " + Version + " ready", Left = 21, Top = 22, AutoSize = true });
        form.Controls.Add(bar);

        Exception failure = null;
        form.Shown += delegate
        {
            new Thread(() =>
            {
                try { Extract(target, part => form.BeginInvoke((Action)(() => bar.Value = (int)(part * 1000)))); }
                catch (Exception error) { failure = error; }
                form.BeginInvoke((Action)form.Close);
            }).Start();
        };
        Application.Run(form);
        if (failure != null) throw failure;
    }

    static void Extract(string target, Action<double> report)
    {
        string temp = target + ".tmp";
        if (Directory.Exists(temp)) Directory.Delete(temp, true);
        using (var zip = OpenApp())
        {
            long total = 0, done = 0;
            foreach (var entry in zip.Entries) total += entry.Length;
            foreach (var entry in zip.Entries)
            {
                string file = Path.Combine(temp, entry.FullName.Replace('/', '\\'));
                if (entry.FullName.EndsWith("/")) { Directory.CreateDirectory(file); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                entry.ExtractToFile(file);
                done += entry.Length;
                report((double)done / total);
            }
        }
        // Only gets its name once it's complete.
        if (Directory.Exists(target)) Directory.Delete(target, true);
        // Virus scanners like to hold on to new files for a moment.
        for (int i = 0; ; i++)
        {
            try { Directory.Move(temp, target); return; }
            catch (IOException) { if (i >= 20) throw; }
            catch (UnauthorizedAccessException) { if (i >= 20) throw; }
            Thread.Sleep(250);
        }
    }
}
