using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Web.Script.Serialization;

internal static class NativeUpdater {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static Dictionary<string, object> ReadJson(string path) {
        return Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
    }
    static string Value(Dictionary<string, object> obj, string key) {
        object value;
        return obj != null && obj.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : "";
    }
    static byte[] Exact(Stream s, int count) {
        var b = new byte[count];
        for (int i = 0; i < count;) {
            int n = s.Read(b, i, count - i);
            if (n == 0) throw new EndOfStreamException();
            i += n;
        }
        return b;
    }
    static void Write(Stream s, object value) {
        byte[] body = Encoding.UTF8.GetBytes(Json.Serialize(value));
        byte[] length = BitConverter.GetBytes(body.Length);
        s.Write(length, 0, length.Length);
        s.Write(body, 0, body.Length);
        s.Flush();
    }
    static object Handle(string[] args, Dictionary<string, object> req) {
        var home = AppDomain.CurrentDomain.BaseDirectory;
        var cfg = ReadJson(Path.Combine(home, "host-config.json"));
        if (args.Length < 1 || args[0].TrimEnd('/') != Value(cfg, "origin").TrimEnd('/'))
            throw new InvalidOperationException("Origin not authorized");
        string action = Value(req, "action");
        if (action != "status" && action != "update" && action != "reloaded") throw new InvalidOperationException("Unknown action");
        // Host configuration is installed locally. Browser messages cannot supply paths or commands.
        string tools = Path.GetFullPath(Value(cfg, "tools"));
        string statePath = Path.Combine(tools, "state.json");
        string command = Path.Combine(tools, "command.txt");
        if (action == "reloaded") {
            var devConfig = ReadJson(Path.Combine(tools, "dev.config.json"));
            var marker = ReadJson(Path.Combine(Value(devConfig, "devBuildDir"), ".dev-build.json"));
            var current = ReadJson(statePath);
            if (Value(req, "builtAt") != Value(marker, "builtAt") ||
                Value(current, "status") != "updated on disk (reload pending)" ||
                !Value(current, "lastTest").StartsWith("PASS"))
                throw new InvalidOperationException("Reload confirmation does not match the verified build");
            current["status"] = "up to date";
            current["extensionReload"] = "ok via popup";
            current["lastError"] = "";
            File.WriteAllText(statePath, Json.Serialize(current), new UTF8Encoding(false));
            File.AppendAllText(Path.Combine(tools, "logs", "sync.log"),
                "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] Extension reload OK via Edge popup." + Environment.NewLine);
        }
        var state = new Dictionary<string, object>();
        if (File.Exists(statePath)) {
            var raw = ReadJson(statePath);
            foreach (string key in new[]{"version","lastCommit","status","lastUpdate","lastTest","lastError","extensionReload","paused","buildMode"})
                state[key] = Value(raw, key);
        }
        bool online = File.Exists(statePath) && DateTime.UtcNow - File.GetLastWriteTimeUtc(statePath) < TimeSpan.FromMinutes(3)
            && Value(state, "status") != "stopped";
        if (action == "update") {
            if (!online) throw new InvalidOperationException("Watcher is not running. Start the tray updater.");
            if (!File.Exists(command)) {
                string temp = Path.Combine(tools, ".native-command-" + Guid.NewGuid().ToString("N") + ".tmp");
                try {
                    File.WriteAllText(temp, "update", new UTF8Encoding(false));
                    try { File.Move(temp, command); }
                    catch (IOException) { if (!File.Exists(command)) throw; }
                } finally { if (File.Exists(temp)) File.Delete(temp); }
            }
        }
        return new {ok=true, online=online, queued=File.Exists(command), state=state};
    }
    public static void Main(string[] args) {
        var input = Console.OpenStandardInput();
        var output = Console.OpenStandardOutput();
        try {
            int length = BitConverter.ToInt32(Exact(input,4),0);
            if (length < 2 || length > 16384) throw new InvalidOperationException("Invalid message size");
            var req = Json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Exact(input,length)));
            if (req == null) throw new InvalidOperationException("Invalid request");
            Write(output, Handle(args,req));
        } catch (Exception ex) { Write(output, new {ok=false,error=ex.Message}); }
    }
}
