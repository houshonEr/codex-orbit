using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using Element = System.Windows.Automation.AutomationElement;

// A child of Orbit, with two anonymous pipes and no network listener.
// No supplied window handles, coordinates, key presses, or arbitrary control labels.
internal static class DesktopLink
{
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr data);
    delegate bool WindowCallback(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
    const int SW_SHOWNOACTIVATE=4;
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder buffer, int length);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr desktop, int type, StringBuilder name, int length, out int needed);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int rights, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern int GetPackageFamilyName(IntPtr handle, ref int size, StringBuilder name);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr handle, int flags, StringBuilder name, ref int size);
    [DllImport("kernel32.dll")] static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
    [DllImport("wtsapi32.dll", CharSet=CharSet.Unicode)] static extern bool WTSQuerySessionInformation(IntPtr server, uint session, int type, out IntPtr data, out int size);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr data);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int type, IntPtr result, int size, out int required);

    static readonly uint LocalSession = (uint)Process.GetCurrentProcess().SessionId;
    const uint WTS_CURRENT_SESSION = 0xffffffff;
    const int WTSSessionInfoEx=25, WTSClientProtocolType=16;
    const int WTSActive=0, WTSDisconnected=4, WTS_SESSIONSTATE_LOCK=0, WTS_SESSIONSTATE_UNLOCK=1;
    enum Desk { Unavailable, Unlocked, Locked }

    static bool Named(IntPtr obj, string expected)
    {
        int needed;
        var name = new StringBuilder(80);
        return obj != IntPtr.Zero && GetUserObjectInformation(obj,2,name,160,out needed) && name.ToString()==expected;
    }

    static bool LocalConsole()
    {
        if (LocalSession==0 || WTSGetActiveConsoleSessionId()!=LocalSession) return false;
        IntPtr data;
        int size;
        if (!WTSQuerySessionInformation(IntPtr.Zero,WTS_CURRENT_SESSION,WTSClientProtocolType,out data,out size)) return false;
        try { return data!=IntPtr.Zero && size>=2 && Marshal.ReadInt16(data)==0; }
        finally { WTSFreeMemory(data); }
    }

    // Only query the calling session. Failure to open the input desktop (e.g.
    // during UAC) is never proof of a locked session and grants no access.
    static Desk Status()
    {
        if (!Named(GetProcessWindowStation(),"WinSta0") ||
            !Named(GetThreadDesktop(GetCurrentThreadId()),"Default")) return Desk.Unavailable;
        IntPtr data;
        int size;
        if (!WTSQuerySessionInformation(IntPtr.Zero,WTS_CURRENT_SESSION,WTSSessionInfoEx,out data,out size)) return Desk.Unavailable;
        try {
            // x64 WTSINFOEXW: the Level 1 union is 8-byte aligned.
            if (IntPtr.Size!=8 || data==IntPtr.Zero || size<20 || Marshal.ReadInt32(data)!=1 ||
                (uint)Marshal.ReadInt32(data,8)!=LocalSession) return Desk.Unavailable;
            int state=Marshal.ReadInt32(data,12), flags=Marshal.ReadInt32(data,16);
            if (flags==WTS_SESSIONSTATE_LOCK && (state==WTSActive || state==WTSDisconnected) && LocalConsole())
                return Desk.Locked;
            if (flags!=WTS_SESSIONSTATE_UNLOCK || state!=WTSActive) return Desk.Unavailable;
        } finally { WTSFreeMemory(data); }
        var desktop = OpenInputDesktop(0, false, 1);
        if (desktop == IntPtr.Zero) return Desk.Unavailable;
        try { return Named(desktop,"Default") ? Desk.Unlocked : Desk.Unavailable; }
        finally { CloseDesktop(desktop); }
    }

    // Compare only the user SID of the already verified package process.
    // No impersonation, desktop switching, or access to logon UI.
    static bool SameUser(View v)
    {
        int pid;
        uint tid=GetWindowThreadProcessId(v.hwnd,out pid);
        if (tid==0 || pid!=v.pid || !Named(GetThreadDesktop(tid),"Default")) return false;
        using (var process=Process.GetProcessById(pid))
            if (process.SessionId!=LocalSession) return false;
        var handle=OpenProcess(0x1000,false,pid);
        if (handle==IntPtr.Zero) return false;
        IntPtr token;
        try { if (!OpenProcessToken(handle,8,out token)) return false; } // TOKEN_QUERY
        finally { CloseHandle(handle); }
        try {
            int size;
            GetTokenInformation(token,1,IntPtr.Zero,0,out size); // TokenUser
            if (size<IntPtr.Size || size>1024) return false;
            var info=Marshal.AllocHGlobal(size);
            try {
                int needed;
                if (!GetTokenInformation(token,1,info,size,out needed)) return false;
                using (var current=WindowsIdentity.GetCurrent())
                    return new SecurityIdentifier(Marshal.ReadIntPtr(info)).Equals(current.User);
            } finally { Marshal.FreeHGlobal(info); }
        } finally { CloseHandle(token); }
    }

    static bool SameDesktop(Request q, View v)
    {
        if ((v.locked && !q.allowLocked) || (q.op!="check" && q.expectedLocked!=v.locked)) return false;
        if (v.locked && v.pid!=0 && (Owner(v.hwnd)!=v.pid || !SameUser(v))) return false;
        return Status()==(v.locked ? Desk.Locked : Desk.Unlocked);
    }

    static int Owner(IntPtr hwnd)
    {
        int pid;
        if (!IsWindowVisible(hwnd) || GetWindowThreadProcessId(hwnd, out pid) == 0) return 0;
        var name = new StringBuilder(160);
        if (GetClassName(hwnd, name, name.Capacity) == 0 || name.ToString() != "Chrome_WidgetWin_1") return 0;
        var handle = OpenProcess(0x1000, false, pid);
        if (handle == IntPtr.Zero) return 0;
        try {
            int size = name.Capacity;
            if (GetPackageFamilyName(handle, ref size, name) != 0 || name.ToString() != "OpenAI.Codex_2p2nqsd0c76g0") return 0;
            var path = new StringBuilder(1024);
            size = path.Capacity;
            if (!QueryFullProcessImageName(handle, 0, path, ref size)) return 0;
            return Regex.IsMatch(path.ToString(), @"\\WindowsApps\\OpenAI\.Codex_[^\\]+\\app\\(ChatGPT|Codex)\.exe$", RegexOptions.IgnoreCase) ? pid : 0;
        } finally { CloseHandle(handle); }
    }

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength=32768 };
    static readonly TreeWalker Tree = TreeWalker.ControlViewWalker;
    static readonly System.Security.Cryptography.HMACSHA256 PageKey = new System.Security.Cryptography.HMACSHA256();
    static readonly string[] Stop = {"停止", "停止生成", "停止任务", "Stop", "Stop generating", "Stop turn"};
    static readonly string[] Send = {"发送", "发送消息", "Send", "Send message"};
    static readonly string[] Steer = {"引导", "立即引导", "追加指令", "立即发送", "Steer", "Steer now", "Send now"};
    static readonly string[] Allow = {"仅允许本次", "允许一次", "仅允许一次", "本次允许", "Allow once", "Approve once", "Allow this time"};
    static readonly string[] Deny = {"拒绝", "拒绝本次", "Deny", "Decline", "Reject"};
    static readonly string[] Approve = {"允许", "批准", "允许本次", "Approve", "Allow", "始终允许", "Always approve"};
    static readonly string[] Remove = {"移除附件", "删除附件", "移除图片", "删除图片", "移除文件", "移除上下文", "Remove attachment", "Remove image", "Remove file", "Remove context"};
    static readonly string[] Queue = {"排队", "加入队列", "排队发送", "Queue", "Queue message"};
    static readonly Regex ApprovalTitle = new Regex(@"^(是否允许|是否要允许|你要允许|你想允许|是否要运行|允许执行|是否同意|Do you want to (allow|run)|Allow Codex to |Would you like to (allow|run)).{1,300}[?？]$", RegexOptions.IgnoreCase);

    sealed class Request
    {
        public string title {get;set;}
        public string op {get;set;}
        public bool paused {get;set;}
        public bool allowLocked {get;set;}
        public bool expectedLocked {get;set;}
        public string text {get;set;}
        public string anchor {get;set;}
        public string request {get;set;}
        public bool go {get;set;}
    }
    sealed class View
    {
        public string code="controls", anchor="", approval="", request="";
        public bool steer, suspend, recover, locked;
        internal string locateKey;
        internal IntPtr hwnd;
        internal int pid;
        internal Element doc, header, editor, stop, submit, yes, no;
    }

    static bool Shown(Element e) { return !e.Current.IsOffscreen && !e.Current.BoundingRectangle.IsEmpty; }
    static bool Active(Element e) { return e != null && Shown(e) && e.Current.IsEnabled; }
    static string Id(Element e) { return String.Join(".", e.GetRuntimeId()); }
    static bool HasParent(Element e, ControlType type)
    {
        for (int i=0; i<6; ++i) {
            e = Tree.GetParent(e);
            if (e == null || e.Current.ControlType == ControlType.Document) return false;
            if (e.Current.ControlType == type) return true;
        }
        return false;
    }
    static Element[] Children(Element parent, ControlType type, TreeScope scope=TreeScope.Descendants)
    {
        return parent.FindAll(scope, new PropertyCondition(Element.ControlTypeProperty, type)).Cast<Element>().ToArray();
    }
    static Element Only(IEnumerable<Element> buttons, string[] names)
    {
        return buttons.Where(b => names.Contains(b.Current.Name)).SingleOrDefault();
    }
    static string Value(Element e)
    {
        return ((ValuePattern)e.GetCurrentPattern(ValuePattern.Pattern)).Current.Value.TrimEnd('\r','\n');
    }
    static Element Header(Element doc, string title)
    {
        var exact = new AndCondition(new PropertyCondition(Element.NameProperty,title),
                                     new PropertyCondition(Element.ControlTypeProperty,ControlType.Button));
        return doc.FindAll(TreeScope.Descendants,exact).Cast<Element>()
              .Where(b=>Shown(b) && HasParent(b,ControlType.ToolBar)).SingleOrDefault();
    }
    static Element Composer(Element doc)
    {
        var editor=Children(doc,ControlType.Edit).Where(Shown).SingleOrDefault();
        if (!Active(editor) || editor.Current.IsPassword ||
            !editor.Current.ClassName.Split(' ').Contains("ProseMirror") ||
            ((ValuePattern)editor.GetCurrentPattern(ValuePattern.Pattern)).Current.IsReadOnly) return null;
        return editor;
    }
    static bool Blank(Element editor)
    {
        // Chromium can expose the empty ProseMirror placeholder as a single line break.
        string raw=((ValuePattern)editor.GetCurrentPattern(ValuePattern.Pattern)).Current.Value;
        return raw=="" || raw=="\n" || raw=="\r\n";
    }

    // Check both the page we would leave and an interrupted turn before
    // offering a separate, explicitly confirmed recovery on that turn.
    static bool Unobstructed(View v, Element header, Element editor, string title)
    {
        var box=Tree.GetParent(editor);
        if (Children(box,ControlType.Image).Any(i=>Shown(i) && !HasParent(i,ControlType.Button))) return false;
        foreach (var b in Children(v.doc,ControlType.Button).Where(Shown)) {
            string label=b.Current.Name.Trim();
            if (Allow.Contains(label) || Deny.Contains(label) || Approve.Contains(label) ||
                Remove.Any(p=>label.StartsWith(p,StringComparison.OrdinalIgnoreCase))) return false;
        }
        // Cache names to avoid a cross-process round trip per history line.
        var cache=new CacheRequest();
        cache.Add(Element.NameProperty);
        cache.Add(Element.IsOffscreenProperty);
        using (cache.Activate())
            if (Children(v.doc,ControlType.Text).Any(t=>!t.Cached.IsOffscreen && ApprovalTitle.IsMatch(t.Cached.Name)))
                return false;
        return ActivePage.Matches(v.hwnd,title,true) && v.doc.Current.Name==title && header.Current.Name==title &&
            Active(header) && Active(editor) && !IsIconic(v.hwnd);
    }

    // A different document title alone is not evidence of another conversation.
    // Its controls describe the source page, independently of whether the
    // requested turn is running or interrupted. Do not send its title upstream.
    static string LocateSource(View v, string title)
    {
        if (String.IsNullOrWhiteSpace(title) || title.Length>256 || title.Any(Char.IsControl)) return null;
        var header=Header(v.doc,title);
        if (!Active(header)) return null;
        var editor=Composer(v.doc);
        if (editor==null || !Blank(editor)) return null;
        var tools=Children(Tree.GetParent(editor),ControlType.Button,TreeScope.Children).Where(Shown).ToArray();
        var stop=Only(tools,Stop);
        var send=Only(tools,Send);
        if ((stop==null ? send==null || Active(send) : !Active(stop) || send!=null) ||
            tools.Any(b=>Steer.Contains(b.Current.Name) || Queue.Contains(b.Current.Name)) ||
            !Unobstructed(v,header,editor,title) || !Blank(editor)) return null;
        // Fresh per helper process. The adapter compares this opaque marker on
        // its second scan, including changes between two otherwise clean pages.
        string identity=v.anchor+Id(v.doc)+":"+Id(header)+":"+Id(editor)+":"+
            (stop==null ? "send:"+Id(send) : "stop:"+Id(stop))+":"+title;
        return BitConverter.ToString(PageKey.ComputeHash(Encoding.UTF8.GetBytes(identity)),0,16)
            .Replace("-","").ToLowerInvariant();
    }

    // Only an unambiguous, fully visible, two-button, one-time prompt is eligible.
    // Rich, collapsed, multi-choice and persistent permission cards stay on the desktop.
    static void Approval(View v, Element yes, Element no)
    {
        v.code = "approval";
        if (!Active(yes) || !Active(no)) return;
        Element parent = Tree.GetParent(yes);
        if (!parent.Equals(Tree.GetParent(no))) return;
        for (int depth=0; depth<3; ++depth, parent=Tree.GetParent(parent)) {
            if (parent == null || parent.Equals(v.doc) || parent.Current.ControlType != ControlType.Group) return;
            var all = parent.FindAll(TreeScope.Descendants, Condition.TrueCondition).Cast<Element>().ToArray();
            if (all.Length>48 || all.Count(e => e.Current.ControlType == ControlType.Button)!=2 ||
                all.Any(e => !Shown(e) || (e.Current.ControlType != ControlType.Button &&
                    e.Current.ControlType != ControlType.Text && e.Current.ControlType != ControlType.Group))) return;
            var lines = all.Where(e => e.Current.ControlType == ControlType.Text && !HasParent(e, ControlType.Button))
                .Select(e => e.Current.Name).Where(s => !String.IsNullOrWhiteSpace(s)).ToArray();
            if (lines.Length == 0) continue;
            string detail = String.Join("\n",lines);
            if (lines.Length<2 || !ApprovalTitle.IsMatch(lines[0]) || detail.Length>3500 ||
                detail.Contains("…") || detail.Contains("...") || lines.Any(s=>s.Length>1600)) return;
            v.yes=yes; v.no=no; v.approval=detail;
            v.request=Id(parent)+":"+Id(yes)+":"+Id(no)+":"+detail;
            v.code="ok";
            return;
        }
    }

    // Include minimized windows in the uniqueness check. The minimized anchor
    // identifies only the window, never a conversation or a permission to send.
    static View Window(Request q)
    {
        var v = new View();
        var desk=Status();
        if (desk==Desk.Unavailable || (desk==Desk.Locked && !q.allowLocked))
            return new View {code="locked"};
        v.locked=desk==Desk.Locked;
        if (q.op!="check" && q.expectedLocked!=v.locked) return new View {code="locked"};
        var candidates = new List<IntPtr>();
        if (!EnumWindows((h,d) => { if (Owner(h)!=0) candidates.Add(h); return true; }, IntPtr.Zero)
            || candidates.Count!=1) { v.code="window"; return v; }
        v.hwnd=candidates[0]; v.pid=Owner(v.hwnd);
        if (v.pid == 0 || IsHungAppWindow(v.hwnd)) { v.code="window"; return v; }
        if (!SameDesktop(q,v)) return new View {code="locked"};
        using (var process=Process.GetProcessById(v.pid))
            v.anchor=v.pid+":"+v.hwnd.ToInt64()+":"+process.StartTime.ToUniversalTime().Ticks+":";
        if (IsIconic(v.hwnd)) v.code="minimized";
        return v;
    }

    static View Scan(Request q, bool filled)
    {
        var v=Window(q);
        if (v.code!="controls") return v;
        var root=Element.FromHandle(v.hwnd);
        var docs=Children(root,ControlType.Document).Where(Shown).ToArray();
        if (docs.Length!=1 || !Value(docs[0]).StartsWith("app://",StringComparison.Ordinal)) return v;
        v.doc=docs[0];
        string current=v.doc.Current.Name;
        if (current!=q.title) {
            v.code="target";
            if (v.locked && q.op=="check" &&
                !String.Equals(current.Trim(),q.title,StringComparison.OrdinalIgnoreCase)) {
                try { v.locateKey=LocateSource(v,current); }
                catch { /* An ambiguous or unreadable page stays manual. */ }
            }
            return v;
        }
        v.header = Header(v.doc,q.title);
        if (v.header==null || !ActivePage.Matches(v.hwnd,q.title)) { v.code="target"; return v; }
        v.anchor+=Id(v.doc);
        var buttons=Children(v.doc,ControlType.Button).Where(Shown).ToArray();
        Element yes=Only(buttons, Allow), no=Only(buttons,Deny);
        if (yes!=null || no!=null || buttons.Any(b=>Approve.Contains(b.Current.Name))) {
            if (q.paused || filled) { v.code="approval"; return v; }
            Approval(v,yes,no);
            return v;
        }
        v.editor=Composer(v.doc);
        if (v.editor==null) return v;
        Element box=Tree.GetParent(v.editor);
        var tools=Children(box,ControlType.Button,TreeScope.Children).Where(Shown).ToArray();
        if (Value(v.editor)!=(filled ? q.text : "") || (q.paused && !filled && !Blank(v.editor)) ||
            Children(box,ControlType.Button).Any(b=>Remove.Any(prefix=>b.Current.Name.StartsWith(prefix,StringComparison.Ordinal)))) {
            v.code="draft"; return v;
        }
        v.stop=Only(tools,Stop);
        v.submit=Only(tools, q.paused ? Send : Steer.Concat(Send).ToArray());
        if (q.paused) {
            // A stopped conversation has one disabled Send button. It may
            // only become enabled after the user approves specific text.
            object pattern;
            if (v.stop!=null || v.submit==null || Only(tools,Steer)!=null || Only(tools,Queue)!=null ||
                !Unobstructed(v,v.header,v.editor,q.title) || !Shown(v.submit) ||
                v.submit.Current.IsEnabled!=filled || !v.submit.TryGetCurrentPattern(InvokePattern.Pattern,out pattern) ||
                (filled ? Value(v.editor)!=q.text : !Blank(v.editor))) return v;
            v.recover=!filled;
        } else if (filled) {
            if (!Active(v.submit) || Only(tools,Queue)!=null) return v;
        } else {
            if (!Active(v.stop)) return v;
            v.suspend=true;
            v.steer=true;
        }
        v.code="ok";
        return v;
    }

    static void Reply(object data) { Console.WriteLine(Json.Serialize(data)); }
    static bool Verify()
    {
        var watch=Stopwatch.StartNew();
        Reply(new { code="verify" });
        string s=Console.ReadLine();
        return s!=null && watch.ElapsedMilliseconds<2000 && Json.Deserialize<Request>(s).go;
    }
    static bool Bound(Request q, View v)
    {
        return v.code=="ok" && v.anchor==q.anchor && Owner(v.hwnd)==v.pid && !IsIconic(v.hwnd) &&
            v.doc.Current.Name==q.title && v.header.Current.Name==q.title && Shown(v.header) && SameDesktop(q,v);
    }

    static object Restore(Request q)
    {
        var denied=new { code="blocked" };
        // An unlocked restore and an explicitly authorized locked reveal are
        // distinct requests. Never carry either one across a session change.
        bool reveal=q.op=="reveal";
        if (q.expectedLocked!=reveal || (reveal && !q.allowLocked) ||
            String.IsNullOrEmpty(q.anchor) || !q.anchor.EndsWith(":",StringComparison.Ordinal) ||
            !String.IsNullOrEmpty(q.text) || !String.IsNullOrEmpty(q.request)) return denied;
        var v=Window(q);
        if (v.locked!=reveal || v.code!="minimized" || v.anchor!=q.anchor || !Verify()) return denied;
        var current=Window(q);
        if (current.locked!=reveal || current.code!="minimized" || current.anchor!=q.anchor ||
            current.hwnd!=v.hwnd || Owner(v.hwnd)!=v.pid || !IsIconic(v.hwnd) || !SameDesktop(q,current))
            return denied;
        // ShowWindow's return value describes prior visibility, not success.
        // Never focus a control or retry. The caller will rescan the original
        // conversation and permissions before offering any subsequent action.
        changed=true;
        ShowWindow(v.hwnd,SW_SHOWNOACTIVATE);
        var after=Window(q);
        if (after.locked!=reveal || after.code!="controls" || after.anchor!=q.anchor ||
            after.hwnd!=v.hwnd || Owner(v.hwnd)!=v.pid || IsIconic(v.hwnd) || !SameDesktop(q,after))
            return new { code="uncertain" };
        return new {code="sent"};
    }

    static object Act(Request q)
    {
        if (q.op=="restore" || q.op=="reveal") return Restore(q);
        var v=Scan(q,false);
        if (q.op=="check") {
            if (!SameDesktop(q,v)) return new View {code="locked"};
            if (v.locateKey!=null) return new {v.code,v.anchor,v.locked,canLocate=true,v.locateKey};
            return v;
        }
        var denied=new { code="blocked" };
        var uncertain=new { code="uncertain" };
        if (!Bound(q,v) || v.request!=q.request) return denied;
        Element button;
        if ((q.op=="steer" && v.steer) || (q.op=="recover" && v.recover)) {
            if (String.IsNullOrWhiteSpace(q.text) || q.text.Length>1000 || q.text.Any(Char.IsControl)
                || q.text.TrimStart().StartsWith("/") || !Verify() || !Bound(q,v) || Value(v.editor)!="") return denied;
            var empty=Scan(q,false);
            if (!Bound(q,empty) || empty.editor==null || !empty.editor.Equals(v.editor)
                || (q.paused && (!empty.submit.Equals(v.submit) || !Blank(empty.editor)))
                || empty.steer!=v.steer || empty.recover!=v.recover || Value(empty.editor)!="") return denied;
            var editor=(ValuePattern)empty.editor.GetCurrentPattern(ValuePattern.Pattern);
            if (!SameDesktop(q,empty)) return denied;
            changed=true;
            editor.SetValue(q.text);
            Thread.Sleep(240);
            var filled=Scan(q,true);
            if (!Bound(q,filled) || filled.submit==null || !filled.editor.Equals(v.editor)) return uncertain;
            string label=filled.submit.Current.Name;
            if (!Verify()) return uncertain;
            var latest=Scan(q,true);
            if (!Bound(q,latest) || latest.editor==null || latest.submit==null ||
                !latest.editor.Equals(v.editor) || !latest.submit.Equals(filled.submit) ||
                latest.submit.Current.Name!=label || Value(latest.editor)!=q.text) return uncertain;
            button=latest.submit;
        } else if (q.op=="suspend" && v.suspend) {
            if (!Verify()) return denied;
            var current=Scan(q,false);
            if (!Bound(q,current) || !current.suspend || !current.stop.Equals(v.stop)) return denied;
            button=current.stop;
            if (!Stop.Contains(button.Current.Name)) return denied;
        } else if ((q.op=="accept" || q.op=="decline") && v.request!="") {
            if (!Verify()) return denied;
            var card=Scan(q,false);
            if (!Bound(q,card) || card.request!=q.request || card.approval!=v.approval) return denied;
            button=q.op=="accept" ? card.yes : card.no;
            if (!(q.op=="accept" ? Allow : Deny).Contains(button.Current.Name)) return denied;
        } else return denied;
        var invoke=(InvokePattern)button.GetCurrentPattern(InvokePattern.Pattern);
        if (!Active(button) || !Bound(q,v)) return changed ? uncertain : denied;
        changed=true;
        invoke.Invoke();
        if (!SameDesktop(q,v) || Owner(v.hwnd)!=v.pid) return uncertain;
        return new {code="sent"};
    }
    static bool changed;
    [MTAThread]
    public static void Main()
    {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        string line;
        while ((line=Console.ReadLine())!=null) {
            changed=false;
            try {
                var q=Json.Deserialize<Request>(line);
                if (String.IsNullOrWhiteSpace(q.title)) throw new ArgumentException();
                Reply(Act(q));
            } catch { Reply(new {code=changed ? "uncertain" : "controls"}); }
        }
    }
}

public static class ActivePage
{
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("352FFBA8-0973-437C-A61F-F64CAFD81DF9")]
    interface Condition {}
    // Read-only subset of Windows UIAutomationClient interfaces, method order from UIAutomationCore.tlb.
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("30CBE57D-D9D0-452A-AB13-7AC5AC4825EE")]
    interface Client
    {
        void CompareElements(); void CompareRuntimeIds(); void GetRootElement();
        Element ElementFromHandle(IntPtr hwnd);
        void ElementFromPoint(); void GetFocusedElement(); void GetRootElementBuildCache();
        void ElementFromHandleBuildCache(); void ElementFromPointBuildCache(); void GetFocusedElementBuildCache();
        void CreateTreeWalker(); void ControlViewWalker(); void ContentViewWalker(); void RawViewWalker();
        void RawViewCondition(); void ControlViewCondition(); void ContentViewCondition();
        void CreateCacheRequest(); void CreateTrueCondition(); void CreateFalseCondition();
        Condition CreatePropertyCondition(int propertyId, [MarshalAs(UnmanagedType.Struct)] object value);
    }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("D22108AA-8AC5-49A5-837B-37BBB3D7591E")]
    interface Element
    {
        void SetFocus(); void GetRuntimeId(); void FindFirst();
        Elements FindAll(int scope, Condition condition);
        void FindFirstBuildCache(); void FindAllBuildCache(); void BuildUpdatedCache();
        [return:MarshalAs(UnmanagedType.Struct)]
        object GetCurrentPropertyValue(int propertyId);
    }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("14314595-B4BC-4055-95F2-58F2E42C9855")]
    interface Elements
    {
        int GetLength();
        Element GetElement(int index);
    }
    public static bool Matches(IntPtr hwnd, string expected, bool quiet=false)
    {
        if (String.IsNullOrWhiteSpace(expected)) return false;
        Client client = (Client)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("FF48DBA4-60EF-4201-AA87-54103EEF594E")));
        Element window = client.ElementFromHandle(hwnd);
        if (quiet) {
            // IsDialog and ARIA roles cover native and web dialogs respectively.
            if (window.FindAll(4,client.CreatePropertyCondition(30174,true)).GetLength()!=0) return false;
            foreach (string role in new[]{"dialog","alertdialog","menu","listbox","tooltip","alert"})
                if (window.FindAll(4,client.CreatePropertyCondition(30101,role)).GetLength()!=0) return false;
        }
        Elements buttons = window.FindAll(4, client.CreatePropertyCondition(30003, 50000));
        int count = 0;
        for (int i = 0, n = buttons.GetLength(); i < n; i++)
        {
            Element element = buttons.GetElement(i);
            string aria = element.GetCurrentPropertyValue(30102) as string;
            if (aria == null || Array.IndexOf(aria.Split(';'), "current=page") < 0) continue;
            if (quiet && (!Object.Equals(element.GetCurrentPropertyValue(30022),false) ||
                          !Object.Equals(element.GetCurrentPropertyValue(30010),true))) return false;
            if (expected != element.GetCurrentPropertyValue(30005) as string) return false;
            ++count;
        }
        return count == 1;
    }
}
