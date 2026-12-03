// Fresh WPF presentation. Calculations, persistence and disclosure remain in Python.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using System.Web.Script.Serialization;
using Forms = System.Windows.Forms;

namespace Denghuo.Native {
    static class GameFocus {
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
        [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,System.Text.StringBuilder text,int maximum);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,System.Text.StringBuilder text,int maximum);
        public static bool OwnsForeground(Dictionary<string,object> game) {
            var hwnd=new IntPtr(Data.Number(game,"hwnd")); uint pid;
            GetWindowThreadProcessId(hwnd,out pid);
            return hwnd!=IntPtr.Zero && pid==(uint)Data.Number(game,"pid") && GetForegroundWindow()==hwnd;
        }
        public static bool EscapeDown { get { return (GetAsyncKeyState(0x1B)&0x8000)!=0; } }
        public static bool Return(Dictionary<string,object> game) {
            // Only the foreground helper may yield focus, and only to the verified game.
            if(EscapeDown) return false;
            uint foregroundPid,gamePid;
            GetWindowThreadProcessId(GetForegroundWindow(),out foregroundPid);
            if(foregroundPid!=(uint)System.Diagnostics.Process.GetCurrentProcess().Id) return false;
            var hwnd=new IntPtr(Data.Number(game,"hwnd")); uint expected=(uint)Data.Number(game,"pid");
            if(hwnd==IntPtr.Zero || expected==0 || !IsWindow(hwnd)) return false;
            GetWindowThreadProcessId(hwnd,out gamePid); if(gamePid!=expected) return false;
            var title=new System.Text.StringBuilder(512); var kind=new System.Text.StringBuilder(128);
            GetWindowText(hwnd,title,title.Capacity); GetClassName(hwnd,kind,kind.Capacity);
            if(!title.ToString().StartsWith("Shattered Pixel Dungeon",StringComparison.Ordinal) ||
                kind.ToString()!="GLFW30" && kind.ToString()!="LWJGL") return false;
            if(IsIconic(hwnd)) return false;
            return !EscapeDown && SetForegroundWindow(hwnd) && GetForegroundWindow()==hwnd;
        }
    }
    static class UI {
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd,int attribute,ref int value,int size);
        static SolidColorBrush ThemeBrush(string key) { return (SolidColorBrush)Application.Current.FindResource(key); }
        public static readonly SolidColorBrush Background=ThemeBrush("CanvasBrush"), Well=ThemeBrush("WellBrush"), Header=ThemeBrush("ChromeBrush"),
            Panel=ThemeBrush("PanelBrush"), Elevated=ThemeBrush("ElevatedBrush"), Line=ThemeBrush("LineBrush"), Strong=ThemeBrush("StrongBrush"), Glow=ThemeBrush("GlowBrush"),
            Ink=ThemeBrush("InkBrush"), Secondary=ThemeBrush("QuietBrush"), Muted=ThemeBrush("MutedBrush"), Gold=ThemeBrush("AccentBrush"), ChromeInk=Secondary,
            Heal=ThemeBrush("HealBrush"), Buff=ThemeBrush("BuffBrush"), Danger=ThemeBrush("DangerBrush"), Curse=ThemeBrush("CurseBrush"),
            Warn=ThemeBrush("WarnBrush"), Stale=ThemeBrush("StaleBrush"), Unknown=ThemeBrush("UnknownBrush"), Revealed=ThemeBrush("RevealedBrush");
        static readonly FontFamily InterfaceFont=(FontFamily)Application.Current.FindResource("InterfaceFont");
        public static readonly FontFamily NumericFont=(FontFamily)Application.Current.FindResource("NumericFont");
        public static void Chrome(Window window) {
            window.UseLayoutRounding=true;
            window.SnapsToDevicePixels=true;
            TextOptions.SetTextFormattingMode(window,TextFormattingMode.Display);
            window.FontFamily=InterfaceFont;
            window.SourceInitialized+=delegate {
                try {
                    IntPtr hwnd=new WindowInteropHelper(window).Handle;
                    int dark=1,round=2;
                    if(DwmSetWindowAttribute(hwnd,20,ref dark,4)!=0) DwmSetWindowAttribute(hwnd,19,ref dark,4);
                    DwmSetWindowAttribute(hwnd,33,ref round,4);
                    Color edge=Glow.Color;
                    int border=edge.R | (edge.G<<8) | (edge.B<<16); // DWMWA_BORDER_COLOR takes a COLORREF.
                    DwmSetWindowAttribute(hwnd,34,ref border,4);
                } catch(DllNotFoundException) {} catch(EntryPointNotFoundException) {}
            };
            using(var stream=typeof(UI).Assembly.GetManifestResourceStream("Denghuo.Lamp.ico"))
                if(stream!=null) window.Icon=BitmapFrame.Create(stream,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
        }
        public static T Name<T>(T element, string name) where T : DependencyObject { AutomationProperties.SetName(element, name); return element; }
        public static TextBlock Text(string text, double size = 12, Brush color = null) { return new TextBlock { Text = text, FontFamily = InterfaceFont, FontSize = size, Foreground = color ?? Ink, TextWrapping = TextWrapping.Wrap, LineHeight = size * 1.45 }; }
        public static TextBox Edit(string name, int max = 1200) { return Name(new TextBox { MaxLength = max, HorizontalAlignment = HorizontalAlignment.Stretch }, name); }
        public static Button Button(string text, Action action, bool primary = false) { var b = Name(new Button { Content = text, HorizontalContentAlignment = HorizontalAlignment.Center, Margin = new Thickness(0,0,6,6) }, text); if (primary) { b.Background = Gold; b.Foreground = Background; } b.Click += delegate { action(); }; return b; }
        public static StackPanel Stack(params UIElement[] children) { var panel = new StackPanel(); foreach (var c in children) panel.Children.Add(c); return panel; }
        public static WrapPanel Buttons(params UIElement[] children) { var panel = new WrapPanel(); foreach (var c in children) panel.Children.Add(c); return panel; }
        public static ScrollViewer Scroll(UIElement body) { return new ScrollViewer { Content = body, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled, CanContentScroll = false, Padding = new Thickness(0,0,4,0) }; }
        public static FrameworkElement Field(string label, FrameworkElement control, string help = "") { var title = Text(label, 12, Muted); title.Margin = new Thickness(0,0,0,6); var panel = Stack(title, control); panel.Margin = new Thickness(0,0,0,14); if (help.Length > 0) { var note = Text(help, 11, Muted); note.Margin = new Thickness(0,4,0,0); panel.Children.Add(note); AutomationProperties.SetHelpText(control, help); } return panel; }
        public static ComboBox Combo(string name, params string[] choices) { var c = Name(new ComboBox(), name); foreach (string value in choices) c.Items.Add(value); if (choices.Length > 0) c.SelectedIndex = 0; return c; }
        public static MenuItem Item(string title, Action action, bool enabled = true) { var item = new MenuItem { Header = title, IsEnabled = enabled }; item.Click += delegate { action(); }; return item; }
        public static void Menu(Button anchor, params object[] items) { if(anchor.ContextMenu!=null) anchor.ContextMenu.IsOpen=false; var menu=new ContextMenu(); menu.PlacementTarget = anchor; menu.Placement = PlacementMode.Bottom; foreach (var item in items) menu.Items.Add(item); anchor.ContextMenu = menu; menu.Closed+=delegate { if(anchor.IsVisible && anchor.IsEnabled) anchor.Focus(); }; menu.IsOpen = true; }
        public static Expander Section(string title, UIElement body, bool expanded = false) { return Name(new Expander { Header = Text(title, 12, Muted), Content = body, IsExpanded = expanded }, title); }
        public static void Replace(TextBox field, string value) { if (field.Text == value) return; int caret = field.CaretIndex, length = field.SelectionLength; field.Text = value; field.Select(Math.Min(caret, value.Length), Math.Min(length, Math.Max(0,value.Length-caret))); }
        public static string Note(string value) { return value.Replace("\r\n", "\n").Replace("\r", "\n"); }
        public static void Fade(FrameworkElement element) { if (!SystemParameters.ClientAreaAnimation) return; element.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(.65, 1, TimeSpan.FromMilliseconds(110))); }
        public static bool InButton(DependencyObject element) { while(element!=null) { if(element is ButtonBase) return true; element=VisualTreeHelper.GetParent(element); } return false; }
        public static FrameworkElement Icon(string key, double size = 19, Brush color = null) {
            if(key=="lamp") {
                var canvas=new Canvas { Width=64, Height=64 };
                foreach(string shape in new[]{"M24 14h16v5h5v6H19v-6h5z M17 28h6v21h18V28h6v26H17z", "M29 27h6v6h5v11H24V33h5z", "M28 36h8v9h-8z", "M25 57h14v3H25z"})
                    canvas.Children.Add(new Path { Data=Geometry.Parse(shape), Fill=color ?? Gold });
                return new Viewbox { Width=size, Height=size, Child=canvas };
            }
            var paths = new Dictionary<string,string> {
                {"lamp","M 8,2 L 12,2 M 10,2 L 10,5 M 6,5 L 14,5 L 16,15 L 4,15 Z M 7,18 L 13,18 M 10,8 L 8,12 L 12,12"},
                {"overview","M 2,11 L 6,11 L 9,3 L 12,17 L 15,9 L 18,9"}, {"inventory","M 5,6 L 15,6 Q 17,6 17,9 L 17,17 L 3,17 L 3,9 Q 3,6 5,6 M 7,6 L 7,3 L 13,3 L 13,6 M 7,11 L 13,11"},
                {"equipment","M 4,3 L 14,13 M 3,2 L 7,3 L 17,13 L 13,17 L 11,15 M 10,14 L 15,9 M 3,17 L 6,14"}, {"alchemy","M 7,2 L 13,2 M 8,2 L 8,8 L 3,16 Q 2,18 5,18 L 15,18 Q 18,18 17,16 L 12,8 L 12,2 M 6,12 L 14,12"},
                {"floor","M 2,16 L 18,16 M 4,16 L 4,12 L 8,12 L 8,8 L 12,8 L 12,4 L 17,4"}, {"lookup","M 3,3 L 8,3 Q 10,3 10,5 Q 10,3 12,3 L 17,3 L 17,17 L 12,17 Q 10,17 10,18 Q 10,17 8,17 L 3,17 Z M 10,5 L 10,17"},
                {"backups","M 3,3 L 16,3 L 18,5 L 18,17 L 2,17 L 2,3 Z M 6,3 L 6,8 L 14,8 L 14,3 M 6,17 L 6,12 L 14,12 L 14,17"}, {"search","M 13,13 L 18,18 M 15,8 A 6,6 0 1 1 3,8 A 6,6 0 1 1 15,8"}, {"external","M 11,3 L 17,3 L 17,9 M 17,3 L 8,12 M 8,3 L 3,3 L 3,17 L 17,17 L 17,12"}, {"settings","M 10,2 L 12,5 L 16,4 L 16,8 L 19,10 L 16,12 L 16,16 L 12,15 L 10,18 L 8,15 L 4,16 L 4,12 L 1,10 L 4,8 L 4,4 L 8,5 Z M 13,10 A 3,3 0 1 1 7,10 A 3,3 0 1 1 13,10"},
                {"collapse","M 5,4 L 11,10 L 5,16 M 15,4 L 15,16"}, {"reset","M 3,9 A 7,7 0 1 1 5,16 M 3,3 L 3,9 L 9,9"}, {"more","M 3,10 L 4,10 M 9,10 L 10,10 M 15,10 L 16,10"} };
            string data; if (!paths.TryGetValue(key,out data)) data = paths["more"];
            return new Viewbox { Width = size, Height = size, Child = new Path { Data = Geometry.Parse(data), Stroke = color ?? (key == "lamp" ? Gold : Muted), StrokeThickness = 1.4, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, Stretch = Stretch.Uniform, Width = 20, Height = 20 } };
        }
        public static ListBoxItem Row(string text, object tag) { return Name(new ListBoxItem { Content = Text(text), Tag = tag }, text); }
        sealed class PixelSprite : FrameworkElement {
            readonly BitmapSource bitmap;
            Rect destination=Rect.Empty;
            public PixelSprite(BitmapSource source) {
                bitmap=source;
                RenderOptions.SetBitmapScalingMode(this,BitmapScalingMode.NearestNeighbor);
                Loaded+=delegate { LayoutUpdated+=UpdatePixels; UpdatePixels(this,EventArgs.Empty); };
                Unloaded+=delegate { LayoutUpdated-=UpdatePixels; };
            }
            void UpdatePixels(object sender,EventArgs args) {
                var source=PresentationSource.FromVisual(this);
                if(source==null || source.CompositionTarget==null || !IsVisible || ActualWidth<=0 || ActualHeight<=0) return;
                // Both the interface zoom and the HWND DPI affect a source pixel's footprint.
                var toRoot=TransformToAncestor(source.RootVisual);
                var toDevice=source.CompositionTarget.TransformToDevice;
                Point begin=toDevice.Transform(toRoot.Transform(new Point()));
                Point end=toDevice.Transform(toRoot.Transform(new Point(ActualWidth,ActualHeight)));
                double left=Math.Ceiling(begin.X-.000001), top=Math.Ceiling(begin.Y-.000001);
                double width=Math.Floor(end.X+.000001)-left, height=Math.Floor(end.Y+.000001)-top;
                double multiple=Math.Floor(Math.Min(width/bitmap.PixelWidth,height/bitmap.PixelHeight));
                Rect next=Rect.Empty;
                if(multiple>=1) {
                    double w=bitmap.PixelWidth*multiple,h=bitmap.PixelHeight*multiple;
                    double sx=(end.X-begin.X)/ActualWidth,sy=(end.Y-begin.Y)/ActualHeight;
                    next=new Rect((left+Math.Floor((width-w)/2)-begin.X)/sx,(top+Math.Floor((height-h)/2)-begin.Y)/sy,w/sx,h/sy);
                }
                if(next!=destination) { destination=next; InvalidateVisual(); }
            }
            protected override void OnRender(DrawingContext context) {
                if(!destination.IsEmpty) context.DrawImage(bitmap,destination);
            }
        }
        static readonly Dictionary<string,BitmapSource> artworkCache = new Dictionary<string,BitmapSource>();
        public static FrameworkElement Artwork(Dictionary<string,object> data, double size = 28, bool cursed=false, long upgrade=0) {
            string encoded=Data.Text(data,"png",""), key=Data.Text(data,"sha256","");
            if(encoded.Length==0 || encoded.Length>12000 || key.Length!=64) return new Border { Width=0 };
            BitmapSource bitmap;
            if(!artworkCache.TryGetValue(key,out bitmap)) {
                try { byte[] bytes=Convert.FromBase64String(encoded); var image=new BitmapImage(); using(var stream=new System.IO.MemoryStream(bytes)) { image.BeginInit(); image.CacheOption=BitmapCacheOption.OnLoad; image.StreamSource=stream; image.EndInit(); } if(image.PixelWidth>256 || image.PixelHeight>256) return new Border { Width=0 }; image.Freeze(); bitmap=image; artworkCache[key]=bitmap; }
                catch(FormatException) { return new Border { Width=0 }; } catch(System.IO.IOException) { return new Border { Width=0 }; } catch(NotSupportedException) { return new Border { Width=0 }; }
            }
            double needed=Math.Max(size,Math.Max(bitmap.PixelWidth,bitmap.PixelHeight)+4);
            double side=needed<=28 ? 28 : needed<=40 ? 40 : Math.Max(64,needed);
            var layers=new Grid { Width=side,Height=side,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,7,0) };
            layers.Children.Add(new Border { Background=Well, BorderBrush=cursed ? Curse : Line, BorderThickness=new Thickness(1),
                CornerRadius=new CornerRadius(5), Padding=new Thickness(1), Child=new PixelSprite(bitmap) });
            if(upgrade>0) {
                var label=Text("+"+upgrade,9,Buff); label.FontFamily=NumericFont; label.FontWeight=FontWeights.Bold;
                layers.Children.Add(new Border { Child=label, Background=Header, BorderBrush=Buff, BorderThickness=new Thickness(1),
                    CornerRadius=new CornerRadius(2), Padding=new Thickness(2,0,2,0), HorizontalAlignment=HorizontalAlignment.Right,
                    VerticalAlignment=VerticalAlignment.Top, Margin=new Thickness(0,-2,-2,0) });
            }
            layers.ToolTip=Data.Text(data,"alt","")+"\n"+Data.Text(data,"caption","");
            return Name(layers,Data.Text(data,"alt","游戏图像"));
        }
        public static FrameworkElement ImageRow(string title, Dictionary<string,object> data, bool heading = false, bool item=false) {
            // Older workspace payloads carry the public display level and curse state in the item caption.
            int quantity=item ? title.IndexOf(" ×",StringComparison.Ordinal) : -1;
            long upgrade=0;
            bool cursed=false;
            if(quantity>0) {
                int plus=title.LastIndexOf(" +",quantity,StringComparison.Ordinal);
                if(plus>=0) Int64.TryParse(title.Substring(plus+2,quantity-plus-2),NumberStyles.None,CultureInfo.InvariantCulture,out upgrade);
                string caption=title.Split('\n')[0];
                cursed=caption.Contains(" · 有诅咒") || caption.EndsWith(" · 诅咒",StringComparison.Ordinal);
            }
            var row=new DockPanel { LastChildFill=true }; var picture=Artwork(data,heading ? 40 : 28,cursed,upgrade); DockPanel.SetDock(picture,Dock.Left); row.Children.Add(picture); var words=Stack(Text(title,heading ? 14 : 12)); words.VerticalAlignment=VerticalAlignment.Center;
            if(heading) ((TextBlock)words.Children[0]).FontWeight=FontWeights.SemiBold;
            row.Children.Add(words); return row;
        }
        public static FrameworkElement ReferenceRow(string name,string kind,Dictionary<string,object> artwork) {
            var row=new DockPanel { LastChildFill=true };
            var arrow=Text("›",15,Muted); arrow.VerticalAlignment=VerticalAlignment.Center; arrow.Margin=new Thickness(5,0,0,0); DockPanel.SetDock(arrow,Dock.Right); row.Children.Add(arrow);
            if(kind.Length>0) { var tag=Text(kind,10,Muted); tag.MaxWidth=94; tag.TextTrimming=TextTrimming.CharacterEllipsis; tag.TextWrapping=TextWrapping.NoWrap; tag.VerticalAlignment=VerticalAlignment.Center; tag.Margin=new Thickness(6,0,0,0); tag.ToolTip=kind; DockPanel.SetDock(tag,Dock.Right); row.Children.Add(tag); }
            var picture=Artwork(artwork,20); DockPanel.SetDock(picture,Dock.Left); row.Children.Add(picture);
            var title=Text(name,12); title.VerticalAlignment=VerticalAlignment.Center; row.Children.Add(title); return row;
        }
        public static Border Card(UIElement body, bool highlighted = false) { return new Border { Child=body, Background=highlighted ? Elevated : Panel, BorderBrush=highlighted ? Glow : Line, BorderThickness=new Thickness(1), CornerRadius=new CornerRadius(6), Padding=new Thickness(8), Margin=new Thickness(0,0,0,6) }; }
        public static void IllustratedArticle(StackPanel body,string text,Dictionary<string,object> artwork,bool item=false) {
            if(artwork.Count==0) { Article(body,text); return; }
            int split=text.IndexOf('\n'); string title=split<0 ? text : text.Substring(0,split); Article(body,split<0 ? "" : text.Substring(split+1)); var heading=ImageRow(title,artwork,true,item); heading.Margin=new Thickness(0,0,0,12); body.Children.Insert(0,heading);
        }
        public static void Article(StackPanel body, string text) {
            body.Children.Clear();
            foreach (string paragraph in text.Replace("\r", "").Split(new[] {"\n\n"}, StringSplitOptions.RemoveEmptyEntries)) {
                if(String.IsNullOrWhiteSpace(paragraph)) continue;
                int split = paragraph.IndexOf('\n');
                if (split > 0) { var title = Text(paragraph.Substring(0,split), 13, Gold); title.Margin = new Thickness(0,14,0,5); body.Children.Add(title); body.Children.Add(Text(paragraph.Substring(split+1))); }
                else { var line = Text(paragraph); line.Margin = new Thickness(0,0,0,10); body.Children.Add(line); }
            }
        }
    }

    sealed class EscapeRelease {
        bool pending;
        public void Press(bool repeat) { if(!repeat) pending=true; }
        public bool Release() { bool accepted=pending; pending=false; return accepted; }
        public void Cancel() { pending=false; }
        public static void Bind(Window window,Action action,Func<bool> enabled,bool preview) {
            var escape=new EscapeRelease();
            KeyEventHandler down=delegate(object sender,KeyEventArgs e) {
                if(e.Key!=Key.Escape || !enabled()) return;
                escape.Press(e.IsRepeat); e.Handled=true;
            };
            // Keep focus here until release, so the game cannot receive a held
            // Escape as a new press when the sidebar yields the foreground.
            window.AddHandler(preview ? Keyboard.PreviewKeyDownEvent : Keyboard.KeyDownEvent,down);
            window.AddHandler(Keyboard.PreviewKeyUpEvent,new KeyEventHandler(delegate(object sender,KeyEventArgs e) {
                if(e.Key!=Key.Escape || !escape.Release()) return;
                e.Handled=true;
                if(window.IsActive && enabled()) action();
            }));
            window.Deactivated+=delegate { escape.Cancel(); };
            window.Closed+=delegate { escape.Cancel(); };
        }
    }

    class Dialog : Window {
        public readonly StackPanel Body = new StackPanel();
        public readonly WrapPanel Actions = new WrapPanel();
        public string Decision = "cancel";
        public bool Silent;
        public double InterfaceScale { get; private set; }
        public Dialog(Window owner, string title, double width = 450, double height = 440) {
            UI.Chrome(this);
            var manager=owner as ManagerForm; var parent=owner as Dialog;
            InterfaceScale=manager!=null ? manager.InterfaceScale : parent!=null ? parent.InterfaceScale : 1;
            Title = "灯火 · " + title; UI.Name(this,Title); MaxWidth = SystemParameters.WorkArea.Width; MaxHeight = SystemParameters.WorkArea.Height;
            MinWidth = Math.Min(320*InterfaceScale,MaxWidth); MinHeight = Math.Min(240*InterfaceScale,MaxHeight); Width = Math.Min(width*InterfaceScale,MaxWidth); Height = Math.Min(height*InterfaceScale,MaxHeight);
            WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.CanResizeWithGrip; Background = UI.Background; Foreground = UI.Ink; FontSize = 13;
            WindowStartupLocation = owner != null && owner.IsVisible ? WindowStartupLocation.CenterOwner : WindowStartupLocation.CenterScreen; if (owner != null && owner.IsVisible) Owner = owner;
            var grid = new Grid { Margin = new Thickness(20), LayoutTransform = new ScaleTransform(InterfaceScale,InterfaceScale) }; grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto }); grid.RowDefinitions.Add(new RowDefinition()); grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var header = new DockPanel { Margin = new Thickness(0,0,0,16) }; var close = UI.Button("×", delegate { Close(); }); close.ToolTip = "关闭并返回"; DockPanel.SetDock(close,Dock.Right); header.Children.Add(close); header.Children.Add(UI.Text(title,18)); header.MouseLeftButtonDown += delegate(object s,MouseButtonEventArgs e) { if (e.OriginalSource is TextBlock) DragMove(); };
            var scroll = UI.Scroll(Body); Grid.SetRow(scroll,1); Grid.SetRow(Actions,2); Actions.Margin = new Thickness(0,14,0,0); grid.Children.Add(header); grid.Children.Add(scroll); grid.Children.Add(Actions); Content = new Border { BorderBrush = UI.Line, BorderThickness = new Thickness(1), Child = grid };
            EscapeRelease.Bind(this,delegate { Close(); },delegate { return true; },true);
        }
        public void Choose(string value) { Decision = value; DialogResult = value != "cancel"; }
        public void CloseSilently() { Silent = true; Close(); }
    }

    sealed class ManagerForm : Window {
        const int MinimumBriefHeight = 140;
        readonly Helper Host;
        readonly Grid root = new Grid(), frame = new Grid(), workspace = new Grid();
        readonly ContentControl content = new ContentControl();
        readonly TextBlock heading = UI.Text("提示",16), source = UI.Text("等待游戏保存",12,UI.Secondary), sourceBrief = UI.Text("等待保存",11,UI.Stale), protection = UI.Text("等待备份",11,UI.Muted);
        readonly TextBlock slotFloor=UI.Text("槽位自动",11,UI.Secondary), handleFloor=UI.Text("—",11,UI.Secondary);
        readonly TextBlock previewIdentity=UI.Text("槽位自动",12), previewHealth=UI.Text("等待保存",11,UI.Secondary), previewTip=UI.Text("",12);
        readonly FrameworkElement handleLamp=UI.Icon("lamp",26);
        readonly Ellipse dangerLamp=new Ellipse { Width=6,Height=6,Fill=UI.Danger,Visibility=Visibility.Hidden };
        readonly Path staleClock=new Path { Data=Geometry.Parse("M 6,1 A 5,5 0 1 1 5.99,1 M 6,3 L 6,6 L 8.5,7.5"), Stroke=UI.Stale, StrokeThickness=1.25,Width=12,Height=12 };
        readonly Border backupPulse=new Border { Background=UI.Heal,Width=17,Height=3,CornerRadius=new CornerRadius(2),Opacity=0 };
        readonly Path shield=new Path { Data=Geometry.Parse("M 7,1 L 12,3 L 12,7 Q 12,10 7,13 Q 2,10 2,7 L 2,3 Z"), Width=14,Height=14,StrokeThickness=1.4,Stroke=UI.Muted,VerticalAlignment=VerticalAlignment.Center };
        readonly ToolTip handlePreview=new ToolTip { Focusable=false,IsHitTestVisible=false,Placement=PlacementMode.Left,MaxWidth=260,Padding=new Thickness(10,7,10,7) };
        string backupOwner, backupStamp;
        readonly StackPanel summary = new StackPanel(), overview = new StackPanel(), floorBody = new StackPanel();
        readonly TextBlock snapshotNotes = UI.Text("",12,UI.Muted);
        readonly Expander sourceDetails;
        readonly Dictionary<string,FrameworkElement> pages = new Dictionary<string,FrameworkElement>();
        readonly Dictionary<string,Button> navigation = new Dictionary<string,Button>();
        readonly Dictionary<string,TextBlock> navigationLabels = new Dictionary<string,TextBlock>();
        readonly List<FrameworkElement> navigationGlyphs = new List<FrameworkElement>();
        readonly Dictionary<string,TaskPane> tasks = new Dictionary<string,TaskPane>();
        readonly ComboBox slot = UI.Combo("存档槽位", "自动跟随", "槽位 1", "槽位 2", "槽位 3", "槽位 4", "槽位 5", "槽位 6");
        readonly CheckBox top = UI.Name(new CheckBox { Content = "独立使用时保持置顶" }, "管理窗口置顶");
        readonly ComboBox startup = UI.Combo("启动时打开","游戏助手","完整网页面板");
        readonly TextBox saveRoot = UI.Edit("当前存档目录",1000);
        readonly ScrollViewer footerScroll;
        readonly DispatcherTimer layoutTimer = new DispatcherTimer();
        readonly Button handle, more;
        Dialog updateDialog;
        TextBlock updateMessage, updateNotes;
        Button updateCheck, updateDownload, updateInstall, updateCancel;
        Dictionary<string,object> updateState = new Dictionary<string,object>();
        public readonly TextBlock Status = UI.Text("",12,UI.Gold);
        public UIElement Editable { get { return frame; } }
        public double InterfaceScale { get { return textScale/100.0; } }
        public bool Collapsed, LayoutRestored;
        public string Page = "overview";
        public double SystemDpi = 96;
        bool rendering, changingLayout = true, shutdown, attached, handleDragged;
        readonly GameDisplay gameDisplay=new GameDisplay();
        Rect expandedBounds = new Rect(0,0,380,460), gameBounds;
        double readerWidth=310, readerHeight=300, briefWidth=310, briefHeight=240;
        bool briefAuto=true, readerAuto=true, defaultPlacement=true, fitQueued;
        int textScale=100;
        Size sizingStart;
        bool Brief { get { return Page=="overview" || Page=="floor"; } }
        int gameX = 16, gameY = 16;
        Point dragStart, dragLocation;
        IInputElement workFocus;
        string floorToken = "", floorSignature = "", floorOwner = "";
        readonly Dictionary<string,UIElement> floorControls = new Dictionary<string,UIElement>();
        Button floorReveal;
        string overviewText = null;
        readonly Dictionary<string,bool> insightExpanded = new Dictionary<string,bool>();
        readonly Dictionary<string,UIElement> insightControls = new Dictionary<string,UIElement>();
        object[] overviewTokens = new object[0];
        object[] overviewArtworks = new object[0];
        readonly Dictionary<string,bool> floorExpanded = new Dictionary<string,bool>();
        public IntPtr Handle { get { return new WindowInteropHelper(this).Handle; } }
        public bool Visible { get { return IsVisible; } }
        public bool TasksDirty { get { foreach (var pane in tasks.Values) if (pane.Dirty) return true; return false; } }
        public Dictionary<string,object> TaskRaw() { var raw = new Dictionary<string,object>(); foreach (var pair in tasks) if (pair.Value.Dirty) raw[pair.Key] = pair.Value.Raw(); return raw; }
        public void RetryTaskEdits() { foreach (var pane in tasks.Values) pane.RetryEdit(); }
        public void FlushTasks() { foreach (var pane in tasks.Values) if (pane.Dirty) pane.Flush(); }
        public void SetTaskPlanMetadata(string page,string name,string note) { if(tasks.ContainsKey(page)) tasks[page].SetPlanMetadata(name,note); }
        public void RenderTask(Dictionary<string,object> data) { string page = Data.Text(data,"page",""); if (tasks.ContainsKey(page)) tasks[page].Render(data); QueueBriefFit(); }
        public void FitContent() { QueueBriefFit(); }
        public ManagerForm(Helper host) {
            UI.Chrome(this);
            Host = host; Title = "灯火 · 随行"; UI.Name(this,Title); Width = 310; Height = 240; MinWidth = 280; MinHeight = MinimumBriefHeight; MaxWidth = MaxHeight = 2400; Background = UI.Background; Foreground = UI.Ink; FontSize = 13;
            WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.CanResize; ShowActivated = false;
            Left = SystemParameters.WorkArea.Right-Width-16; Top = SystemParameters.WorkArea.Top+40;
            frame.RowDefinitions.Add(new RowDefinition { Height = new GridLength(28) }); frame.RowDefinitions.Add(new RowDefinition()); frame.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var chrome = new Grid { Background = UI.Header }; chrome.ColumnDefinitions.Add(new ColumnDefinition()); chrome.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var brand = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(8,0,0,0) };
            var lamp=UI.Icon("lamp",17,UI.Gold); lamp.Margin=new Thickness(2,0,5,0); brand.Children.Add(lamp);
            var brandText = UI.Text("灯火",12,UI.Ink); brandText.FontWeight = FontWeights.SemiBold; brandText.Margin = new Thickness(3,0,0,0); brandText.VerticalAlignment=VerticalAlignment.Center; brand.Children.Add(brandText);
            brand.Children.Add(new Border { Child=slotFloor, Background=UI.Elevated, BorderBrush=UI.Line, BorderThickness=new Thickness(1), CornerRadius=new CornerRadius(9), Padding=new Thickness(6,0,6,0),Margin=new Thickness(6,0,0,0) }); chrome.Children.Add(brand);
            chrome.MouseLeftButtonDown += delegate(object s,MouseButtonEventArgs e) { if (!Host.Frozen && !UI.InButton(e.OriginalSource as DependencyObject)) { DragMove(); defaultPlacement=false; SaveLayout(); } };
            var tools = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0,0,6,0) };

            var panel = UI.Button("",OpenPanel); panel.Content=UI.Icon("external",14,UI.ChromeInk); UI.Name(panel,"打开完整面板"); panel.ToolTip="完整面板";
            var collapse = UI.Button("",delegate { Host.Send("collapse"); }); collapse.Content=UI.Icon("collapse",14,UI.ChromeInk); UI.Name(collapse,"收起侧栏"); collapse.ToolTip="收起侧栏";
            more = UI.Button("",ShowMore); more.Content = UI.Icon("more",16,UI.ChromeInk); UI.Name(more,"更多操作"); more.ToolTip = "方案、备份、窗口与设置";
            foreach(Button tool in new[]{panel,collapse,more}) { tool.MinHeight=26; tool.Style = (Style)FindResource("ChromeButton"); tool.Padding = new Thickness(7,3,7,3); tool.Margin = new Thickness(0); tool.MinWidth = 28; tools.Children.Add(tool); }
            Grid.SetColumn(tools,1); chrome.Children.Add(tools); frame.Children.Add(chrome);
            workspace.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto }); workspace.RowDefinitions.Add(new RowDefinition()); Grid.SetRow(workspace,1);
            var tabs = new UniformGrid { Columns = 4, Margin = new Thickness(6,0,6,0) };
            foreach (string[] pair in new[] {new[]{"overview","本局"},new[]{"lookup","图鉴"},new[]{"inventory","背包"},new[]{"backups","存档"}}) {
                string key = pair[0]; var icon = UI.Icon(key=="overview" ? "floor" : key,12); icon.VerticalAlignment = VerticalAlignment.Center; icon.Margin = new Thickness(0,0,4,0); navigationGlyphs.Add(icon); var name = UI.Text(pair[1],12,UI.Muted); name.VerticalAlignment = VerticalAlignment.Center;
                var inside = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center }; inside.Children.Add(icon); inside.Children.Add(name);
                var button = UI.Button("",delegate { OpenPage(key); }); button.Content = inside; button.Padding = new Thickness(1,5,1,5); button.Margin = new Thickness(1,0,1,0); button.Background = Brushes.Transparent; button.ToolTip = pair[1]; UI.Name(button,pair[1]); tabs.Children.Add(button); navigation[key] = button; navigationLabels[key] = name;
            }
            workspace.Children.Add(new Border { BorderBrush = UI.Line, BorderThickness = new Thickness(0,0,0,1), Child = tabs });
            var area = new Grid { Margin = new Thickness(10,6,8,2) }; area.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto }); area.RowDefinitions.Add(new RowDefinition()); heading.FontWeight = FontWeights.SemiBold; heading.Margin = new Thickness(0,0,0,8); area.Children.Add(heading); Grid.SetRow(content,1); area.Children.Add(content); Grid.SetRow(area,1); workspace.Children.Add(area); frame.Children.Add(workspace);
            var footer = new StackPanel { Margin = new Thickness(10,0,18,2) };
            var stamp = new DockPanel(); var backupStatus=new StackPanel { Orientation=Orientation.Horizontal,Margin=new Thickness(6,0,0,0) };
            backupStatus.Children.Add(shield); protection.Margin=new Thickness(3,0,0,0); backupStatus.Children.Add(protection);
            DockPanel.SetDock(backupStatus,Dock.Right); stamp.Children.Add(backupStatus); stamp.Children.Add(sourceBrief);
            sourceDetails=UI.Section("存档详情",UI.Stack(source,snapshotNotes,UI.Buttons(UI.Button("刷新",delegate { Host.Send("refresh"); }),UI.Button("存档历史",delegate { OpenPage("backups"); }),UI.Button("角色条件",delegate { OpenPage("character"); }))),false); sourceDetails.Header=stamp; sourceDetails.Margin=new Thickness(0); footer.Children.Add(sourceDetails);
            sourceDetails.Expanded+=delegate { QueueBriefFit(); }; sourceDetails.Collapsed+=delegate { QueueBriefFit(); };
            Status.Margin = new Thickness(0,3,0,0); Status.Visibility = Visibility.Collapsed; footer.Children.Add(Status); footerScroll = UI.Scroll(footer); footerScroll.MaxHeight = 170; Grid.SetRow(footerScroll,2); frame.Children.Add(footerScroll);

            var grip = UI.Name(new Thumb { Width = 18, Height = 18, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Bottom, Cursor = Cursors.SizeNWSE, ToolTip = "拖动调整窗口大小" }, "调整窗口大小");
            var gripArea = new FrameworkElementFactory(typeof(Border)); gripArea.SetValue(Border.BackgroundProperty,Brushes.Transparent); var gripVisual = new FrameworkElementFactory(typeof(Path)); gripVisual.SetValue(Path.DataProperty,Geometry.Parse("M 6,16 L 16,6 M 11,16 L 16,11")); gripVisual.SetValue(Path.StrokeProperty,UI.Muted); gripVisual.SetValue(Path.StrokeThicknessProperty,1.0); gripArea.AppendChild(gripVisual); grip.Template = new ControlTemplate(typeof(Thumb)) { VisualTree = gripArea };
            grip.DragDelta += delegate(object sender,DragDeltaEventArgs e) { if (Host.Frozen) return; if(Brief) briefAuto=false; else readerAuto=false; Width = Math.Max(MinWidth,Math.Min(MaxWidth,Width+e.HorizontalChange)); Height = Math.Max(MinHeight,Math.Min(MaxHeight,Height+e.VerticalChange)); }; grip.DragCompleted += delegate { ClampBounds(); SaveLayout(); }; Grid.SetRow(grip,2); frame.Children.Add(grip);
            summary.Focusable=true; overview.Children.Add(summary); overview.Children.Add(floorBody);

            pages["overview"] = UI.Scroll(overview); pages["floor"] = pages["overview"];
            foreach (string page in new[]{"inventory","equipment","alchemy","character","map","backups"}) { var pane = new TaskPane(Host,page); tasks[page] = pane; pages[page] = pane; }
            var indicator=new Grid { Height=12 }; indicator.Children.Add(dangerLamp); indicator.Children.Add(staleClock);
            staleClock.HorizontalAlignment=HorizontalAlignment.Center; handleLamp.Opacity=.45;
            handleFloor.FontFamily=UI.NumericFont; handleFloor.FontWeight=FontWeights.SemiBold; handleFloor.TextAlignment=TextAlignment.Center;
            var expandMark=UI.Text("‹",13,UI.Gold); expandMark.TextAlignment=TextAlignment.Center;
            handle=UI.Button("",delegate { Expand(); Activate(); });
            handle.Content=UI.Stack(indicator,handleLamp,handleFloor,expandMark,backupPulse);
            handle.Margin=new Thickness(0); handle.Padding=new Thickness(2); handle.Background=UI.Header;
            handle.BorderThickness=new Thickness(1); handle.BorderBrush=UI.Glow; handle.Visibility=Visibility.Collapsed;
            previewIdentity.FontWeight=FontWeights.SemiBold; previewTip.Margin=new Thickness(0,4,0,0);
            handlePreview.Content=UI.Stack(previewIdentity,previewHealth,previewTip);
            handle.ToolTip=handlePreview; ToolTipService.SetInitialShowDelay(handle,250); ToolTipService.SetShowDuration(handle,15000);
            UI.Name(handle,"展开灯火助手");
            handle.PreviewMouseLeftButtonDown += delegate { dragStart = PointToScreen(Mouse.GetPosition(this)); dragLocation = new Point(Left,Top); handleDragged = false; handle.CaptureMouse(); };
            handle.PreviewMouseMove += delegate { if (Mouse.LeftButton != MouseButtonState.Pressed || !handle.IsMouseCaptured) return; Point p = PointToScreen(Mouse.GetPosition(this)); double scale = SystemDpi/96; if ((p-dragStart).Length > 6) { handleDragged = true; Left = dragLocation.X+(p.X-dragStart.X)/scale; Top = dragLocation.Y+(p.Y-dragStart.Y)/scale; } };
            handle.PreviewMouseLeftButtonUp += delegate(object s,MouseButtonEventArgs e) { handle.ReleaseMouseCapture(); if (handleDragged) { defaultPlacement=false; expandedBounds.X = Left; expandedBounds.Y = Top; ClampBounds(); SaveLayout(); } else { Expand(); Activate(); } e.Handled = true; };
            var handleMenu = new ContextMenu(); handleMenu.Items.Add(UI.Item("展开灯火",delegate { Expand(); Activate(); })); handleMenu.Items.Add(UI.Item("恢复默认大小与位置",ResetLayout)); handleMenu.Items.Add(UI.Item("退出灯火",delegate { Host.Send("exit"); })); handle.ContextMenu = handleMenu;
            root.Children.Add(frame); root.Children.Add(handle); Content = new Border { BorderBrush = UI.Line, BorderThickness = new Thickness(1), Child = root };
            frame.AddHandler(Expander.ExpandedEvent,new RoutedEventHandler(delegate { QueueBriefFit(); }));
            frame.AddHandler(Expander.CollapsedEvent,new RoutedEventHandler(delegate { QueueBriefFit(); }));
            slot.SelectionChanged += delegate { if (!rendering && !Host.Frozen) Host.Send("slot","index",slot.SelectedIndex); }; top.Checked += delegate { PinChanged(); }; top.Unchecked += delegate { PinChanged(); };
            SourceInitialized += delegate { var hwndSource = HwndSource.FromHwnd(Handle); if (hwndSource != null) { SystemDpi = 96*hwndSource.CompositionTarget.TransformToDevice.M11; hwndSource.AddHook(WindowMessage); } };
            layoutTimer.Interval = TimeSpan.FromMilliseconds(250); layoutTimer.Tick += delegate { layoutTimer.Stop(); SaveLayout(); }; SizeChanged += delegate { bool small=ActualHeight<480 && !Collapsed; frame.RowDefinitions[0].Height=new GridLength(28); heading.Margin=new Thickness(0,0,0,small ? 4 : 8); footerScroll.MaxHeight=Math.Min(220,Math.Max(32,ActualHeight/InterfaceScale*.25)); QueueLayout(); }; LocationChanged += delegate { QueueLayout(); };
            Loaded+=delegate { QueueBriefFit(); };
            IsVisibleChanged += delegate { Host.VisibilityAll(); }; Closing += delegate(object s,CancelEventArgs e) { if (!shutdown) { e.Cancel = true; Host.Send("collapse"); } };
            EscapeRelease.Bind(this,delegate { Host.Send("collapse"); },delegate { return !Host.Frozen; },false);
            PreviewKeyDown += delegate(object s,KeyEventArgs e) { if (e.Key == Key.F1) Host.Send("panel","page","help"); if (e.Key == Key.F && Keyboard.Modifiers == ModifierKeys.Control) { OpenPage("lookup"); Host.Lookup.FocusSearch(); e.Handled = true; } };
            PreviewGotKeyboardFocus+=delegate(object s,KeyboardFocusChangedEventArgs e) { var element=e.NewFocus as DependencyObject; if(element!=null && content.IsAncestorOf(element)) workFocus=e.NewFocus; };
            new WindowInteropHelper(this).EnsureHandle(); expandedBounds = new Rect(Left,Top,Width,Height);
        }
        IntPtr WindowMessage(IntPtr hwnd,int msg,IntPtr wParam,IntPtr lParam,ref bool handled) {
            if(msg==0x231) sizingStart=new Size(Width,Height);
            if(msg==0x232) { if(!Collapsed && (Math.Abs(Width-sizingStart.Width)>1 || Math.Abs(Height-sizingStart.Height)>1)) { if(Brief) briefAuto=false; else readerAuto=false; } defaultPlacement=false; SaveLayout(); }
            if (msg == 0x84 && !Collapsed) { long value = lParam.ToInt64(); int x = (short)(value&65535), y = (short)((value>>16)&65535); Point p = PointFromScreen(new Point(x,y)); bool left = p.X < 6, right = p.X > ActualWidth-6, topEdge = p.Y < 6, bottom = p.Y > ActualHeight-6; int hit = topEdge ? left ? 13 : right ? 14 : 12 : bottom ? left ? 16 : right ? 17 : 15 : left ? 10 : right ? 11 : 0; if (hit != 0) { handled = true; return new IntPtr(hit); } }
            return IntPtr.Zero;
        }
        void PinChanged() { if (!rendering && !Host.Frozen) Host.Send("pin_manager","checked",top.IsChecked == true); }
        public void Mount(string page,FrameworkElement pane) { if (page == "settings") {
            saveRoot.IsReadOnly=true; saveRoot.TextWrapping=TextWrapping.Wrap; saveRoot.AcceptsReturn=true;
            startup.SelectionChanged+=delegate { if(!rendering && !Host.Frozen) Host.Send("startup_surface","value",startup.SelectedIndex==0 ? "native" : "panel"); };
            var connection = UI.Stack(UI.Text("连接更改立即应用；保存按钮仅保存跟随与快捷键。",13,UI.Muted),UI.Field("已应用的存档目录（可选择复制）",saveRoot),UI.Field("存档槽位",slot),top,UI.Field("启动时打开",startup),UI.Buttons(UI.Button("选择并连接存档目录…",delegate { using (var picker = new Forms.FolderBrowserDialog { Description = "选择包含 game1、game2 等文件夹的存档目录", SelectedPath=saveRoot.Text, ShowNewFolderButton = false }) { if (Helper.Modal(delegate { return picker.ShowDialog(new NativeOwner(Handle)); }) == Forms.DialogResult.OK) Host.Send("directory","path",picker.SelectedPath); } }),UI.Button("刷新存档",delegate { Host.Send("refresh"); }),UI.Button("重新读取已应用连接",delegate { Host.Send("reload_connection"); })));
            Host.Settings.Connection = connection; Host.Settings.Prepend(connection); pages[page] = pane;
        } else pages[page] = pane; }
        public void OpenPage(string page) { if (Host.Frozen) return; if (page == "lookup") Host.Send("show_lookup","preserve_view",true); else if (page == "settings") Host.Send("show_settings"); else if (page == "plans") Host.Send("choose_plan","surface","lookup"); else if (page != "overview" && page != "floor") Host.Send("game_page","page",page); ShowPage(page); }
        public void ShowPage(string page) {
            if(!pages.ContainsKey(page)) return;
            bool changed=Page!=page; if(Page=="inventory" && page!="inventory") Host.Send("leave_inventory");
            if(changed && !changingLayout) RememberGeometry();
            Page=page; summary.Visibility=page=="floor" ? Visibility.Collapsed : Visibility.Visible; content.Content=pages[page];
            if(changed && !changingLayout) {
                changingLayout=true;
                if(Collapsed) { expandedBounds.Width=Brief ? briefWidth : readerWidth; expandedBounds.Height=Brief ? briefHeight : readerHeight; }
                else { UsePageSize(); ClampBounds(); expandedBounds=new Rect(Left,Top,Width,Height); }
                changingLayout=false;
            }
            var names=new Dictionary<string,string> {{"overview","最近局势"},{"inventory","背包"},{"equipment","装备比较"},{"alchemy","炼金计划"},{"floor","本层"},{"lookup","图鉴"},{"character","角色条件"},{"map","已探索地图"},{"backups","存档历史"},{"plans","我的方案"},{"settings","设置"}};
            heading.Text=names[page]; heading.Visibility=navigation.ContainsKey(page) || page=="floor" || page=="map" ? Visibility.Collapsed : Visibility.Visible;
            string selected=page=="equipment" ? "inventory" : page=="map" || page=="floor" ? "overview" : page=="character" ? "overview" : page;
            foreach(var pair in navigation) {
                bool active=pair.Key==selected; pair.Value.Background=Brushes.Transparent;
                pair.Value.BorderThickness=new Thickness(0,0,0,active ? 2 : 0); pair.Value.BorderBrush=UI.Gold;
                navigationLabels[pair.Key].Foreground=active ? UI.Gold : UI.Muted; navigationLabels[pair.Key].FontWeight=active ? FontWeights.SemiBold : FontWeights.Normal;
                AutomationProperties.SetItemStatus(pair.Value,active ? "当前页面" : "");
            }
            if(changed) UI.Fade(content); Host.VisibilityAll(); if(!changingLayout) { SaveLayout(); QueueBriefFit(); }
        }
        void OpenPanel() {
            if(Host.Frozen) return;
            string page=Page;
            switch(Page) {
                case "floor": case "map": page="scouting"; break;
                case "equipment": page="inventory"; break;
                case "lookup": page="library"; break;
                case "character": case "plans": page="workspace"; break;
            }
            Host.Send("panel","page",page);
        }
        void ShowMore() {
            var compatible=UI.Item("兼容全屏",ToggleGameDisplay); compatible.IsCheckable=true; compatible.IsChecked=gameDisplay.Active;
            compatible.ToolTip="关闭游戏内全屏后开启；再次点击恢复窗口。";
            UI.Menu(more,UI.Item("炼金计划",delegate { OpenPage("alchemy"); }),UI.Item("我的方案",delegate { OpenPage("plans"); }),UI.Item("继续编辑草稿…",delegate { Host.Send("list_drafts"); }),
                new Separator(),UI.Item("立即备份已保存进度",delegate { Host.Send("capture"); }),UI.Item("刷新存档",delegate { Host.Send("refresh"); }),UI.Item("存档历史",delegate { OpenPage("backups"); }),
                new Separator(),compatible,UI.Item("界面大小 · "+textScale+"%",ChooseScale),UI.Item((Brief ? briefAuto : readerAuto) ? "已按内容调整高度" : "高度适应内容",delegate { if(Brief) briefAuto=true; else readerAuto=true; QueueBriefFit(); SaveLayout(); },!(Brief ? briefAuto : readerAuto)),UI.Item("恢复默认大小与位置",ResetLayout),UI.Item("设置",delegate { OpenPage("settings"); }),UI.Item("完整面板",OpenPanel),
                UI.Item(Data.Text(updateState,"state","")=="available" ? "更新灯火 · "+Data.Text(updateState,"latest_version","") : "软件更新",ShowUpdates),
                new Separator(),UI.Item("退出灯火",delegate { Host.Send("exit"); }));
        }
        void ToggleGameDisplay() {
            if(Host.Frozen) return;
            try {
                if(gameDisplay.Active) gameDisplay.Restore(); else gameDisplay.Enable();
                Error("");
                // Finish closing the menu before yielding its focus. Only this
                // explicit display transition may reassert our own tool window.
                Dispatcher.BeginInvoke(DispatcherPriority.Background,new Action(delegate {
                    if(gameDisplay.CanReturnFocus) GameFocus.Return(gameDisplay.Game);
                    RaiseForCompatibleGame();
                }));
            } catch(Win32Exception exc) { Error("兼容全屏未切换："+exc.Message); }
              catch(InvalidOperationException exc) { Error(exc.Message); }
        }
        void RaiseForCompatibleGame() {
            if(gameDisplay.Active && IsVisible && GameFocus.OwnsForeground(gameDisplay.Game)) {
                Topmost=false; Topmost=true;
            }
        }
        void UpdateAction(string action) { if(!Host.Frozen) Host.Send("update","update_action",action); }
        void ShowUpdates() {
            if(updateDialog!=null) { updateDialog.Activate(); return; }
            updateDialog=new Dialog(this,"软件更新",380,260);
            updateMessage=UI.Text("",14); updateNotes=UI.Text("",13,UI.Muted);
            updateCheck=UI.Button("检查更新",delegate { UpdateAction("check"); });
            updateDownload=UI.Button("下载新版",delegate { UpdateAction("download"); },true);
            updateInstall=UI.Button("退出并安装",delegate { UpdateAction("install"); },true);
            updateCancel=UI.Button("取消下载",delegate { UpdateAction("cancel"); });
            updateDialog.Body.Children.Add(updateMessage);
            updateDialog.Body.Children.Add(UI.Section("更新内容",updateNotes,false));
            updateDialog.Actions.Children.Add(updateCheck); updateDialog.Actions.Children.Add(updateDownload); updateDialog.Actions.Children.Add(updateInstall);
            updateDialog.Actions.Children.Add(updateCancel);
            updateDialog.Closed+=delegate { updateDialog=null; };
            RenderUpdates(updateState); updateDialog.Show();
        }
        void RenderUpdates(Dictionary<string,object> value) {
            updateState=value; string status=Data.Text(value,"state","idle");
            bool available=status=="available" || status=="ready";
            more.ToolTip=available ? "有新版 · 更多操作" : "方案、备份、窗口与设置";
            UI.Name(more,available ? "更多操作 · 有新版" : "更多操作");
            more.Content=UI.Icon("more",18,available ? UI.Gold : UI.ChromeInk);
            if(updateDialog==null) return;
            string progress=status=="downloading" ? " "+Data.Number(value,"progress")+"%" : "";
            updateMessage.Text="灯火 "+Data.Text(value,"current_version","")+"\n"+Data.Text(value,"message","")+progress;
            updateNotes.Text=Data.Text(value,"notes","");
            ((Expander)updateDialog.Body.Children[1]).Visibility=updateNotes.Text.Length>0 ? Visibility.Visible : Visibility.Collapsed;
            bool busy=status=="checking" || status=="downloading" || status=="verifying" || status=="installing";
            updateCheck.IsEnabled=!Host.Frozen && !busy;
            updateDownload.Visibility=status=="available" ? Visibility.Visible : Visibility.Collapsed;
            updateInstall.Visibility=status=="ready" && Data.Flag(value,"can_install") ? Visibility.Visible : Visibility.Collapsed;
            updateCancel.Visibility=status=="downloading" ? Visibility.Visible : Visibility.Collapsed;
            updateCancel.IsEnabled=!Host.Frozen;
            updateDownload.IsEnabled=updateInstall.IsEnabled=!Host.Frozen && !busy;
            if(status=="ready" && !Data.Flag(value,"can_install")) updateMessage.Text+="\n源码运行，请使用正式安装版更新";
        }
        void QueueLayout() { if (!changingLayout && !Host.Frozen) { layoutTimer.Stop(); layoutTimer.Start(); } }
        void ClampBounds() { var scale = SystemDpi/96; var area = Forms.Screen.FromRectangle(new System.Drawing.Rectangle((int)(Left*scale),(int)(Top*scale),(int)(Width*scale),(int)(Height*scale))).WorkingArea; double x=area.Left/scale,y=area.Top/scale,w=area.Width/scale,h=area.Height/scale;
            if(!Collapsed) { double zoom=textScale/100.0; MinWidth=Math.Min(280*zoom,w); MinHeight=Math.Min((Brief ? MinimumBriefHeight : 180)*zoom,h); }
            Width = Math.Min(Width,w); Height = Math.Min(Height,h); Left = Math.Max(x,Math.Min(Left,x+w-Width)); Top = Math.Max(y,Math.Min(Top,y+h-Height)); }
        void SizeHandle() { Width=42*InterfaceScale; Height=88*InterfaceScale; ClampBounds(); }
        public void Collapse() { if (Collapsed) return; RememberGeometry(); changingLayout = true; if (WindowState != WindowState.Normal) WindowState = WindowState.Normal; expandedBounds = new Rect(Left,Top,Width,Height); Collapsed = true; frame.Visibility = Visibility.Collapsed; MinWidth = MinHeight = 0; ResizeMode = ResizeMode.NoResize; handle.Visibility = Visibility.Visible; SizeHandle(); changingLayout = false; SaveLayout(); Host.VisibilityAll(); }
        static UIElement DisclosureTarget(UIElement target) {
            var section=target as Expander; if(section==null) return target;
            section.ApplyTemplate(); return section.Template.FindName("title",section) as UIElement ?? section;
        }
        public void RebindTaskFocus(string page,Dictionary<string,Control> before,Dictionary<string,Control> after,UIElement fallback,IInputElement priorFocus) {
            string key=null; Control nearest=null; var focused=workFocus as DependencyObject; foreach(var item in before) if((Object.ReferenceEquals(workFocus,item.Value) || (focused!=null && item.Value.IsAncestorOf(focused))) && (nearest==null || nearest.IsAncestorOf(item.Value))) { key=item.Key; nearest=item.Value; }
            if(key==null) return;
            bool restore=IsActive && !Collapsed && Page==page && priorFocus==workFocus;
            Control target; bool retained=after.TryGetValue(key,out target) && target.IsEnabled;
            bool same=retained && Object.ReferenceEquals(before[key],target);
            if(!same) workFocus=DisclosureTarget(retained ? target : fallback);
            if(same && Keyboard.FocusedElement==workFocus) return;
            var next=workFocus as UIElement;
            if(restore) Dispatcher.BeginInvoke(new Action(delegate { if(IsActive && !Collapsed && Page==page && next!=null && next.IsVisible && next.IsEnabled) next.Focus(); }));
        }
        void RememberGeometry() {
            if(Collapsed) return;
            if(Brief) { briefWidth=Width; briefHeight=Height; }
            else { readerWidth=Width; readerHeight=Height; }
        }
        void UsePageSize() {
            double zoom=textScale/100.0; MinWidth=280*zoom; MinHeight=(Brief ? MinimumBriefHeight : 180)*zoom;
            Width=Math.Max(MinWidth,Brief ? briefWidth : readerWidth); Height=Math.Max(MinHeight,Brief ? briefHeight : readerHeight);
            frame.RowDefinitions[0].Height=new GridLength(28);
        }
        void ChooseScale() {
            Dispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle,new Action(delegate {
                var dialog=new Dialog(this,"界面大小",340,180); dialog.MinHeight=Math.Min(160*dialog.InterfaceScale,dialog.MaxHeight);
                var choices=new UniformGrid { Columns=3 };
                foreach(int size in new[]{100,115,130}) { int value=size; var choose=UI.Button(value+"%",delegate {
                    SetScale(value); dialog.Close();
                },value==textScale); choices.Children.Add(choose); }
                dialog.Body.Children.Add(choices); Helper.Modal(dialog.ShowDialog);
                if(more.IsVisible && !Host.Frozen) more.Focus();
            }));
        }
        void SetScale(int value) {
            if(value==textScale || Host.Frozen) return;
            RememberGeometry(); double ratio=(double)value/textScale;
            changingLayout=true;
            readerWidth*=ratio; readerHeight*=ratio; briefWidth*=ratio; briefHeight*=ratio;
            textScale=value; ScaleInterface();
            if(Collapsed) { expandedBounds.Width=Brief ? briefWidth : readerWidth; expandedBounds.Height=Brief ? briefHeight : readerHeight; SizeHandle(); }
            else { UsePageSize(); ClampBounds(); RememberGeometry(); expandedBounds=new Rect(Left,Top,Width,Height); }
            changingLayout=false; QueueBriefFit(); SaveLayout();
        }
        void ScaleInterface() {
            var transform=new ScaleTransform(InterfaceScale,InterfaceScale);
            root.LayoutTransform=transform; handlePreview.LayoutTransform=transform;
        }
        double ReaderContentHeight(FrameworkElement pane,double width) {
            // A constrained ScrollViewer reports its viewport as DesiredSize. Measure
            // its actual content without a scrollbar to include wrapped action rows.
            var grid=pane as Grid;
            if(grid==null) { pane.Measure(new Size(width,Double.PositiveInfinity)); return pane.DesiredSize.Height; }
            var rows=new double[Math.Max(1,grid.RowDefinitions.Count)];
            foreach(UIElement child in grid.Children) {
                if(child.Visibility==Visibility.Collapsed) continue;
                var scroll=child as ScrollViewer; var inner=scroll==null ? null : scroll.Content as FrameworkElement;
                double height;
                if(inner!=null) { inner.Measure(new Size(Math.Max(120,width-scroll.Padding.Left-scroll.Padding.Right-scroll.Margin.Left-scroll.Margin.Right),Double.PositiveInfinity)); height=inner.DesiredSize.Height+scroll.Padding.Top+scroll.Padding.Bottom+scroll.Margin.Top+scroll.Margin.Bottom; }
                else { child.Measure(new Size(width,Double.PositiveInfinity)); height=child.DesiredSize.Height; }
                int row=Math.Min(rows.Length-1,Grid.GetRow(child)); rows[row]=Math.Max(rows[row],height);
            }
            double total=0;foreach(double height in rows) total+=height;return total;
        }
        void QueueBriefFit(int pass=0) {
            if(fitQueued || changingLayout || !(Brief ? briefAuto : readerAuto) || Collapsed) return;
            fitQueued=true;
            Dispatcher.BeginInvoke(DispatcherPriority.Loaded,new Action(delegate {
                fitQueued=false;
                if(changingLayout || !(Brief ? briefAuto : readerAuto) || Collapsed) return;
                double zoom=textScale/100.0, client=frame.ActualWidth>0 ? frame.ActualWidth : (Width-2)/zoom;
                double available=Math.Max(180,client-32);
                var body=Brief ? (FrameworkElement)overview : pages[Page];
                double readerContent=Brief ? 0 : ReaderContentHeight(body,Math.Max(180,content.ActualWidth>0 ? content.ActualWidth : client-18));
                if(Brief) body.Measure(new Size(available,Double.PositiveInfinity));
                footerScroll.Measure(new Size((Width-2)/zoom,Double.PositiveInfinity));
                double chrome=Math.Max(2,Height-frame.ActualHeight*zoom);
                var view=(ScrollViewer)pages["overview"];
                double desired=Brief && view.ViewportHeight>0 && !Double.IsInfinity(view.ViewportHeight) ? Height+(body.DesiredSize.Height-view.ViewportHeight)*zoom : (28+31+10+(Brief ? body.DesiredSize.Height : readerContent)+footerScroll.DesiredSize.Height+(heading.Visibility==Visibility.Visible ? heading.DesiredSize.Height : 0))*zoom+chrome;
                if(!Brief && body.ActualHeight>0 && !Double.IsInfinity(body.ActualHeight)) desired=Height+(readerContent-body.ActualHeight+2)*zoom;
                double target=Math.Max(MinHeight,Math.Min(420*zoom,Math.Ceiling(desired)));
                if(Math.Abs(Height-target)<1) return;
                double previousHeight=Height; var previousBounds=new Rect(Left,Top,Width,Height); changingLayout=true; Height=target; ClampBounds(); if(Brief) briefHeight=Height; else readerHeight=Height;
                expandedBounds=new Rect(Left,Top,Width,Height); changingLayout=false;
                if(expandedBounds==previousBounds) return;
                SaveLayout();
                // The footer limit depends on the new height. Recheck after layout,
                // stopping at screen constraints and bounding rounding oscillation.
                if(pass<6 && Math.Abs(Height-previousHeight)>=1) QueueBriefFit(pass+1);
            }));
        }
        public void Expand() {
            if(!Collapsed) return;
            changingLayout=true; Collapsed=false; handlePreview.IsOpen=false; handle.Visibility=Visibility.Collapsed; ResizeMode=ResizeMode.CanResize;
            Left=expandedBounds.X; Top=expandedBounds.Y; UsePageSize(); frame.Visibility=Visibility.Visible; ClampBounds();
            changingLayout=false; SaveLayout(); QueueBriefFit(); Host.VisibilityAll();
            Dispatcher.BeginInvoke(new Action(delegate { var focus=workFocus as UIElement; if(focus!=null && focus.IsVisible && focus.IsEnabled) focus.Focus(); }));
        }
        public void FlushLayout() { layoutTimer.Stop(); SaveLayout(false,true); }
        public void SaveLayout(bool reset=false,bool exiting=false) {
            if(changingLayout || Host.Frozen && !exiting) return;
            RememberGeometry(); LayoutRestored=true;
            Rect normal=Collapsed ? expandedBounds : new Rect(Left,Top,Width,Height);
            if(attached) { gameX=(int)Math.Round(Left-gameBounds.Left); gameY=(int)Math.Round(Top-gameBounds.Top); }
            Host.Send(reset ? "layout_reset" : "window_layout","layout",Data.Map(
                "width",Math.Max(280,(int)Math.Round(readerWidth)),"height",Math.Max(180,(int)Math.Round(readerHeight)),"reader_auto",readerAuto,
                "brief_width",Math.Max(280,(int)Math.Round(briefWidth)),"brief_height",Math.Max(MinimumBriefHeight,(int)Math.Round(briefHeight)),
                "brief_auto",briefAuto,"text_scale",textScale,"follow_default",defaultPlacement,"x",(int)Math.Round(normal.X),"y",(int)Math.Round(normal.Y),
                "game_x",gameX,"game_y",gameY,"collapsed",Collapsed,"page",Page));
        }
        public void ApplyLayout(Dictionary<string,object> d) {
            changingLayout=true; bool collapsed=Data.Flag(d,"collapsed");
            gameX=(int)Data.Number(d,"game_x"); gameY=(int)Data.Number(d,"game_y");
            readerWidth=Math.Max(280,Data.Number(d,"width")); readerHeight=Math.Max(180,Data.Number(d,"height")); readerAuto=Data.Flag(d,"reader_auto");
            briefWidth=Math.Max(280,Data.Number(d,"brief_width")); briefHeight=Math.Max(MinimumBriefHeight,Data.Number(d,"brief_height"));
            briefAuto=Data.Flag(d,"brief_auto"); textScale=d.ContainsKey("text_scale") ? (int)Data.Number(d,"text_scale") : 100;
            ScaleInterface();
            string restoredPage=Data.Text(d,"page","overview");
            if(restoredPage=="floor" && !d.ContainsKey("brief_width")) { briefWidth=readerWidth; briefHeight=readerHeight; briefAuto=false; }
            ShowPage(restoredPage); UsePageSize();
            defaultPlacement=Data.Flag(d,"follow_default");
            if(d.ContainsKey("x") && d["x"]!=null) { Left=Data.Number(d,"x"); Top=Data.Number(d,"y"); }
            ClampBounds(); expandedBounds=new Rect(Left,Top,Width,Height); changingLayout=false;
            if(collapsed) Collapse(); else QueueBriefFit();
        }
        void DefaultPosition() {
            double scale=SystemDpi/96;
            var rect=attached ? gameBounds : new Rect(Left,Top,Width,Height);
            var area=Forms.Screen.FromRectangle(new System.Drawing.Rectangle((int)(rect.X*scale),(int)(rect.Y*scale),(int)(rect.Width*scale),(int)(rect.Height*scale))).WorkingArea;
            double right=area.Right/scale, left=area.Left/scale;
            double expandedWidth=Collapsed ? (Brief ? briefWidth : readerWidth) : Width;
            if(attached) {
                Left=gameBounds.Right+12+expandedWidth<=right ? gameBounds.Right+12 : gameBounds.Left-12-expandedWidth>=left ? gameBounds.Left-12-expandedWidth : gameBounds.Right-expandedWidth-12;
                Top=gameBounds.Top+12;
            } else { Left=right-expandedWidth-16; Top=area.Top/scale+40; }
            ClampBounds(); gameX=(int)Math.Round(Left-gameBounds.Left); gameY=(int)Math.Round(Top-gameBounds.Top);
            expandedBounds.X=Left; expandedBounds.Y=Top;
        }
        void ResetLayout() {
            bool collapsed=Collapsed; Expand(); changingLayout=true;
            double zoom=textScale/100.0; readerWidth=310*zoom; readerHeight=300*zoom; briefWidth=310*zoom; briefHeight=240*zoom; briefAuto=readerAuto=true; defaultPlacement=!attached;
            UsePageSize(); DefaultPosition(); expandedBounds=new Rect(Left,Top,Width,Height); changingLayout=false;
            if(collapsed) Collapse(); else QueueBriefFit(); SaveLayout(true);
        }
        public void FollowGame(Dictionary<string,object> d) {
            var rect=Data.Array(d,"rect");
            if(rect.Length==4) {
                double scale=SystemDpi/96;
                gameBounds=new Rect(Convert.ToDouble(rect[0])/scale,Convert.ToDouble(rect[1])/scale,(Convert.ToDouble(rect[2])-Convert.ToDouble(rect[0]))/scale,(Convert.ToDouble(rect[3])-Convert.ToDouble(rect[1]))/scale);
                attached=true; changingLayout=true;
                if(defaultPlacement) { DefaultPosition(); defaultPlacement=false; }
                else { Left=gameBounds.Left+gameX; Top=gameBounds.Top+gameY; ClampBounds(); expandedBounds.X=Left; expandedBounds.Y=Top; }
                changingLayout=false; Topmost=true;
            } else { attached=false; Topmost=top.IsChecked==true; }
            if(attached) { if(Data.Flag(d,"visible") && !IsVisible) Show(); else if(!Data.Flag(d,"visible") && IsVisible) Hide(); Host.VisibilityAll(); }
            if(attached && Data.Flag(d,"visible")) RaiseForCompatibleGame();
        }
        public void CloseForShutdown() {
            try { gameDisplay.Restore(); }
            catch(Win32Exception exc) { Console.Error.WriteLine("恢复游戏窗口失败："+exc.Message); }
            shutdown=true; layoutTimer.Stop(); Close();
        }
        public void Error(string text) { if(Status.Text==text) return; Status.Text=text; Status.Visibility=String.IsNullOrEmpty(text) ? Visibility.Collapsed : Visibility.Visible; QueueBriefFit(); }
        string FloorFocusKey(IInputElement focused) {
            var target=focused as DependencyObject; string best="";
            if(target==null) return best;
            foreach(var pair in floorControls) if((Object.ReferenceEquals(pair.Value,target) || pair.Value.IsAncestorOf(target)) && pair.Key.Length>best.Length) best=pair.Key;
            return best;
        }
        UIElement FloorFocusTarget(string key) {
            UIElement target; if(floorControls.TryGetValue(key,out target)) return target;
            int role=key.LastIndexOf('|'); string path=role<0 ? key : key.Substring(0,role);
            while(path.Length>0) { if(floorControls.TryGetValue(path+"|header",out target)) return target; int slash=path.LastIndexOf('/'); path=slash<0 ? "" : path.Substring(0,slash); }
            var fallback=floorControls["|map"]; return fallback.Visibility==Visibility.Visible && fallback.IsEnabled ? fallback : navigation["overview"];
        }
        void FloorNodes(StackPanel parent,object[] nodes,string path) {
            foreach(object raw in nodes) {
                var row=raw as Dictionary<string,object>; if(row==null) continue;
                string id=Data.Text(row,"id", ""), identity=path+"/"+id; var children=Data.Array(row,"children"); var body=new StackPanel();
                // Revealed contents are a list; only each object's details need a disclosure.
                if(id=="hidden") { FloorNodes(parent,children,identity); continue; }
                if(path.StartsWith("/hidden") && children.Length>0) {
                    if(!id.StartsWith("hidden-")) { var label=UI.Text(Data.Text(row,"text",""),11,Data.Flag(row,"caution") ? UI.Gold : UI.Muted); label.Margin=new Thickness(0,4,0,1); parent.Children.Add(label); }
                    FloorNodes(parent,children,identity); continue;
                }
                string detail=Data.Text(row,"detail",""); if(detail.Length>0) {
                    if(id=="monsters") {
                        bool conditions;
                        floorExpanded.TryGetValue(identity+"/conditions",out conditions);
                        var scope=UI.Section("出现范围与条件",UI.Stack(UI.Text(detail,12,UI.Muted)),conditions);
                        scope.Expanded+=delegate { floorExpanded[identity+"/conditions"]=true; };
                        scope.Collapsed+=delegate { floorExpanded[identity+"/conditions"]=false; };
                        body.Children.Add(scope);
                        floorControls[identity+"/conditions|header"]=scope;
                    }
                    else body.Children.Add(UI.Text(detail,12,UI.Muted));
                }
                if(identity.StartsWith("/monsters/") && (id.StartsWith("actors.mobs.") || id.StartsWith("levels.") || id.StartsWith("items.quest."))) {
                    var button=UI.Button("查看数值",delegate { Host.Send("floor_reference","id",id,"token",floorToken); }); body.Children.Add(button); floorControls[identity+"|reference"]=button;
                }
                bool floorItem=identity.StartsWith("/hidden/") && id.StartsWith("item-floor-");
                if(floorItem) {
                    var button=UI.Button("查看物品数值",delegate { Host.Send("floor_item_reference","id",id,"token",floorToken); });
                    UI.Name(button,"查看物品数值 · "+Data.Text(row,"text","")); button.HorizontalAlignment=HorizontalAlignment.Left;
                    body.Children.Add(button); floorControls[identity+"|reference"]=button;
                }
                FloorNodes(body,children,identity);
                if(body.Children.Count>0) {
                    bool expanded; if(!floorExpanded.TryGetValue(identity,out expanded)) expanded=Data.Flag(row,"expanded");
                    var section=UI.Section(Data.Text(row,"text",""),body,expanded); floorControls[identity+"|header"]=section;
                    if(Data.Object(row,"artwork").Count>0) section.Header=UI.ImageRow(Data.Text(row,"text",""),Data.Object(row,"artwork"),false,floorItem);
                    section.Expanded+=delegate { floorExpanded[identity]=true; }; section.Collapsed+=delegate { floorExpanded[identity]=false; };
                    if(floorItem) { section.Margin=new Thickness(0); parent.Children.Add(UI.Card(section)); }
                    else parent.Children.Add(section);
                } else { var text=UI.Text(Data.Text(row,"text","")); text.Margin=new Thickness(0,0,0,8); parent.Children.Add(text); }
            }
        }
        void RenderFloor(Dictionary<string,object> guide) {
            floorToken=Data.Text(guide,"token","");
            var presentation=new Dictionary<string,object>(guide); presentation.Remove("token");
            string signature=new JavaScriptSerializer { MaxJsonLength=524288 }.Serialize(presentation);
            if(signature==floorSignature) return;
            string owner=Data.Text(guide,"owner",""); bool sameOwner=owner==floorOwner;
            var oldFocus=Keyboard.FocusedElement; bool focused=floorBody.IsKeyboardFocusWithin;
            string key=FloorFocusKey(focused ? oldFocus : workFocus);
            var scroll=pages["floor"] as ScrollViewer; double position=sameOwner ? scroll.VerticalOffset : 0;
            if(!sameOwner) floorExpanded.Clear();
            floorBody.Children.Clear(); floorControls.Clear();
            object[] savedNodes=Data.Array(guide,"nodes"); bool hasFloor=savedNodes.Length>0, revealed=Data.Flag(guide,"revealed");
            var header=new DockPanel { Margin=new Thickness(0,0,0,2) };
            floorReveal=UI.Button(revealed ? "收起" : "揭示",delegate { Host.Send("reveal_floor","token",floorToken); }); floorReveal.IsEnabled=Data.Flag(guide,"enabled"); floorReveal.FontSize=11; floorReveal.MinHeight=25; floorReveal.Padding=new Thickness(7,3,7,3); floorReveal.Margin=new Thickness(3,0,0,0); floorReveal.Background=Brushes.Transparent; floorReveal.Foreground=UI.Gold; UI.Name(floorReveal,revealed ? "收起本层隐藏内容" : "揭示本层隐藏内容");
            floorReveal.ToolTip="只读查看；不改变游戏与背包。保存更新后自动收起。";
            DockPanel.SetDock(floorReveal,Dock.Right); header.Children.Add(floorReveal);
            var browse=UI.Button("楼层 ›",delegate { OpenPage("map"); }); browse.MinHeight=25; browse.FontSize=11; browse.Padding=new Thickness(5,3,5,3); browse.Margin=new Thickness(0); browse.Background=Brushes.Transparent; browse.Foreground=UI.Muted; UI.Name(browse,"浏览其他楼层"); DockPanel.SetDock(browse,Dock.Right); header.Children.Add(browse);
            var title=UI.Text("隐藏内容",12); title.VerticalAlignment=VerticalAlignment.Center; header.Children.Add(title);
            header.Visibility=hasFloor ? Visibility.Visible : Visibility.Collapsed; browse.Visibility=hasFloor ? Visibility.Visible : Visibility.Collapsed; floorBody.Children.Add(header); floorControls["|map"]=browse; floorControls["/hidden|reveal"]=floorReveal;
            if(!hasFloor) { var connect=UI.Button("连接存档",delegate { OpenPage("settings"); Host.Settings.OpenConnection(); },true); connect.FontSize=11; floorBody.Children.Add(connect); }
            if(revealed) foreach(object raw in savedNodes) { var row=raw as Dictionary<string,object>; if(row!=null && Data.Text(row,"id","")=="hidden") { title.ToolTip=Data.Text(row,"detail",""); FloorNodes(floorBody,new[]{raw},""); } }
            floorBody.Margin=new Thickness(0,0,0,4); floorSignature=signature; floorOwner=owner;
            UIElement target=DisclosureTarget(FloorFocusTarget(sameOwner ? key : ""));
            if(key.Length>0) workFocus=target;
            Dispatcher.BeginInvoke(DispatcherPriority.Loaded,new Action(delegate {
                if(floorSignature!=signature) return;
                if(focused && IsActive && Brief && !Collapsed && (Object.ReferenceEquals(Keyboard.FocusedElement,oldFocus) || Keyboard.FocusedElement==null || Object.ReferenceEquals(Keyboard.FocusedElement,this))) target.Focus();
                scroll.ScrollToVerticalOffset(position);
            }));
        }
        static Border HealingValue(string label,string value) {
            var amount=UI.Text("+"+value+" HP",14,UI.Heal);
            amount.FontFamily=UI.NumericFont; amount.FontWeight=FontWeights.SemiBold;
            return new Border { Child=UI.Stack(UI.Text(label,10,UI.Secondary),amount), Background=UI.Well,
                BorderBrush=UI.Line, BorderThickness=new Thickness(1), CornerRadius=new CornerRadius(4), Padding=new Thickness(6,3,6,3) };
        }
        FrameworkElement Insight(Dictionary<string,object> row) {
            string id=Data.Text(row,"id",""), entry=Data.Text(row,"resource_entry","");
            string title=Data.Text(row,"resource_name",Data.Text(row,"title","")), severity=Data.Text(row,"severity","");
            if(entry.Length>0 && row.ContainsKey("quantity")) title+=" ×"+Data.Text(row,"quantity","");
            var name=UI.Text(title,13); name.FontWeight=FontWeights.SemiBold; name.VerticalAlignment=VerticalAlignment.Center;
            var headingRow=new DockPanel(); object[] rawActions=Data.Array(row,"actions");
            if(severity!="critical" && rawActions.Length>0 && (!row.ContainsKey("show_artwork") || Data.Flag(row,"show_artwork"))) {
                int index=(int)Data.Number((Dictionary<string,object>)rawActions[0],"index");
                if(index>=0 && index<overviewArtworks.Length) {
                    var art=UI.Artwork((Dictionary<string,object>)overviewArtworks[index],28,Data.Flag(row,"cursed"),Data.Number(row,"upgrade"));
                    DockPanel.SetDock(art,Dock.Left); headingRow.Children.Add(art);
                }
            }
            headingRow.Children.Add(name);
            var header=UI.Stack(headingRow);
            var healing=Data.Object(row,"healing");
            string brief=Data.Text(row,"compact_summary",Data.Text(row,"summary",""));
            if(healing.ContainsKey("first") && healing.ContainsKey("total")) {
                bool instant=Data.Text(healing,"timing","gradual")=="instant";
                var first=HealingValue(instant ? "本次即时恢复" : entry=="items.waterskin" ? "饮用首次恢复" : "单瓶首次恢复",Data.Text(healing,"first",""));
                var total=HealingValue(instant ? "本次合计" : "逐回合最多",Data.Text(healing,"total",""));
                first.Margin=new Thickness(0,0,2,0); total.Margin=new Thickness(2,0,0,0);
                var values=new UniformGrid { Columns=2,Margin=new Thickness(0,5,0,0) };
                values.Children.Add(first); values.Children.Add(total); header.Children.Add(values);
                brief=Data.Text(healing,"note","");
                if(brief.Length==0) brief=Data.Text(row,"assumption","");
            }
            if(brief.Length>0) { var text=UI.Text(brief,11,UI.Secondary); text.Margin=new Thickness(0,3,0,0); header.Children.Add(text); }
            var body=new StackPanel();
            foreach(string key in new[]{"body","assumption","basis"}) {
                string value=Data.Text(row,key,""); if(value.Length>0 && value!=brief) body.Children.Add(UI.Text(value,11,UI.Secondary));
            }
            var actions=new WrapPanel();
            foreach(object raw in rawActions) {
                var action=(Dictionary<string,object>)raw; int index=(int)Data.Number(action,"index"); if(index<0 || index>=overviewTokens.Length) continue;
                string text=Data.Text(action,"text","查看数值");
                var button=UI.Button(text,delegate { Host.Send("reference","index",index,"token",Convert.ToString(overviewTokens[index])); });
                button.FontSize=11; button.Background=UI.Elevated; button.Foreground=UI.Gold;
                actions.Children.Add(button); insightControls[id+"/"+text]=button;
            }
            if(actions.Children.Count>0) { actions.Margin=new Thickness(0,5,0,0); body.Children.Add(actions); }
            bool expanded; insightExpanded.TryGetValue(id,out expanded);
            var section=UI.Section(title,body,expanded); section.Header=header; section.Margin=new Thickness(0);
            section.Expanded+=delegate { insightExpanded[id]=true; }; section.Collapsed+=delegate { insightExpanded[id]=false; }; insightControls[id]=section;
            var card=UI.Card(section);
            if(entry.Length==0) {
                card.BorderThickness=new Thickness(3,1,1,1);
                card.BorderBrush=severity=="critical" ? UI.Danger : id.StartsWith("curse_") ? UI.Curse :
                    severity=="warning" || Data.Number(row,"priority")==1 ? UI.Warn : UI.Gold;
            }
            return card;
        }
        void RenderOverview(Dictionary<string,object> data) {
            overviewTokens=Data.Array(data,"reference_tokens"); overviewArtworks=Data.Array(data,"reference_artworks");
            var rows=new List<Dictionary<string,object>>(); var seen=new HashSet<string>();
            foreach(string group in new[]{"insights","secondary_advice"}) foreach(object raw in Data.Array(data,group)) {
                var row=raw as Dictionary<string,object>; if(row==null) continue;
                // Python orders primary action limits, equipment warnings and useful resources.
                // Secondary rows only supplement these with other confirmed resource results.
                if(group=="secondary_advice" && (Data.Text(row,"resource_entry","").Length==0 || !Data.Flag(row,"has_result"))) continue;
                if(seen.Add(Data.Text(row,"id",""))) rows.Add(row);
            }
            var pinned=Data.Object(data,"pinned_reference"); string readError=Data.Text(data,"read_error","");
            var artKeys=new List<string>(); foreach(object art in overviewArtworks) artKeys.Add(Data.Text((Dictionary<string,object>)art,"sha256",""));
            string signature=new JavaScriptSerializer { MaxJsonLength=524288 }.Serialize(Data.Map("rows",rows,"art",artKeys,"pin",pinned,"read_error",readError));
            if(signature==overviewText) return; overviewText=signature;
            string focusKey=""; var focused=workFocus as DependencyObject;
            foreach(var pair in insightControls) if(pair.Key.Length>focusKey.Length && (pair.Value==focused || focused!=null && pair.Value.IsAncestorOf(focused))) focusKey=pair.Key;
            bool restore=focusKey.Length>0 && IsActive && !Collapsed && Brief && Keyboard.FocusedElement==workFocus;
            summary.Children.Clear(); insightControls.Clear();
            if(readError.Length>0) {
                var reconnect=UI.Button("检查连接",delegate { OpenPage("settings"); Host.Settings.OpenConnection(); }); reconnect.ToolTip=readError;
                summary.Children.Add(UI.Buttons(reconnect,UI.Button("重试",delegate { Host.Send("refresh"); })));
            } else foreach(var row in rows) summary.Children.Add(Insight(row));
            if(pinned.Count>0) {
                var open=UI.Button("",delegate { OpenPage("lookup"); Host.Send("view_pin","surface","lookup"); });
                string title=Data.Text(pinned,"title","固定参考"), value=Data.Text(pinned,"summary","");
                open.Content=UI.Stack(UI.Text(title,12),UI.Text(value,10,UI.Muted)); open.HorizontalContentAlignment=HorizontalAlignment.Stretch; open.Padding=new Thickness(0,5,0,5); open.Margin=new Thickness(0); open.Background=Brushes.Transparent; UI.Name(open,title+" · "+value); summary.Children.Add(open); insightControls["__pin"]=open;
            }
            UIElement target; if(!insightControls.TryGetValue(focusKey,out target)) target=summary.Children.Count>0 ? (UIElement)summary : navigation["overview"];
            target=DisclosureTarget(target);
            if(focusKey.Length>0) { workFocus=target; if(restore) Dispatcher.BeginInvoke(new Action(delegate { if(IsActive && !Collapsed && Brief && target.IsVisible) target.Focus(); })); }
            QueueBriefFit();
        }
        void UpdateBackupPulse(Dictionary<string,object> hud,bool eligible) {
            string owner=Data.Text(hud,"owner",""), stamp=Data.Text(hud,"backup_stamp","");
            bool waiting=Data.Text(hud,"backup_state","")=="waiting";
            if(owner!=backupOwner) {
                backupOwner=owner; backupStamp=stamp.Length>0 || waiting ? stamp : null;
                backupPulse.BeginAnimation(OpacityProperty,null);
                return;
            }
            if(!eligible) backupPulse.BeginAnimation(OpacityProperty,null);
            if(stamp.Length==0) {
                if(backupStamp==null && waiting) backupStamp="";
                return; // A pending poll never clears the last confirmed receipt.
            }
            if(stamp==backupStamp) return;
            if(backupStamp!=null && eligible && Collapsed && IsVisible) {
                var pulse=new DoubleAnimation(1,SystemParameters.ClientAreaAnimation ? 0 : 1,TimeSpan.FromMilliseconds(1800));
                pulse.FillBehavior=FillBehavior.Stop; backupPulse.BeginAnimation(OpacityProperty,pulse);
            }
            backupStamp=stamp;
        }
        void RenderStatus(Dictionary<string,object> data) {
            var hud=Data.Object(data,"hud");
            string floor=Data.Text(hud,"depth",""), slotText=Data.Text(hud,"slot",Data.Number(data,"slot")==0 ? "自动" : Data.Text(data,"slot","自动"));
            slotFloor.Text="槽位 "+slotText+(floor.Length>0 ? " · "+floor+"F" : "");
            handleFloor.Text=floor.Length>0 ? floor+"F" : "—";
            string freshness=Data.Text(hud,"freshness","waiting"), badge=Data.Text(data,"source_badge","等待保存");
            if(freshness=="offline") badge=Data.Text(data,"read_error","").Length>0 ? "读取受阻" : "离线快照";
            else if(freshness=="waiting") badge="等待保存";
            else if(freshness=="fresh") badge="新鲜快照";
            string savedAt=Data.Text(hud,"saved_at","");
            sourceBrief.Text=(savedAt.Length>0 ? savedAt+" · " : "")+badge;
            bool fresh=freshness=="fresh", dangerous=fresh && Data.Flag(hud,"critical");
            sourceBrief.Foreground=fresh ? UI.Secondary : UI.Stale;
            source.Text=Data.Text(data,"source","等待游戏保存"); sourceBrief.ToolTip=Data.Text(data,"source_brief",source.Text);
            snapshotNotes.Text=Data.Text(data,"snapshot_notes","");
            protection.Text=Data.Text(data,"protection","等待备份");
            string backup=Data.Text(hud,"backup_state","");
            if(backup=="working") protection.Text="核对备份中";
            Brush shieldColor=Data.Flag(hud,"protected") ? UI.Heal : backup=="blocked" ? UI.Danger : backup=="paused" ? UI.Stale : UI.Muted;
            protection.Foreground=shield.Stroke=shieldColor;
            UI.Name(sourceDetails,"连接与备份 · "+sourceBrief.Text+" · "+protection.Text);
            handleLamp.Opacity=fresh ? 1 : .42;
            dangerLamp.Visibility=dangerous ? Visibility.Visible : Visibility.Hidden;
            staleClock.Visibility=fresh ? Visibility.Hidden : Visibility.Visible;
            handle.BorderBrush=dangerous ? UI.Danger : fresh ? UI.Glow : UI.Strong;
            UpdateBackupPulse(hud,fresh && !dangerous);

            string hero=Data.Text(hud,"hero",""), hp=Data.Text(data,"hp",""), ht=Data.Text(data,"ht","");
            previewIdentity.Text=slotFloor.Text+(hero.Length>0 ? " · "+hero : "");
            previewHealth.Text=(hp.Length>0 && ht.Length>0 ? "HP "+hp+"/"+ht+" · " : "")+sourceBrief.Text;
            string tip=Data.Text(hud,"tip","");
            previewTip.Text=tip.Length==0 || fresh ? tip : "快照提醒 · "+tip;
            previewTip.Visibility=tip.Length>0 ? Visibility.Visible : Visibility.Collapsed;
            previewTip.Foreground=dangerous ? UI.Danger : fresh ? UI.Gold : UI.Secondary;
            AutomationProperties.SetHelpText(handle,previewIdentity.Text+" · "+previewHealth.Text+" · "+previewTip.Text);
        }
        public void Render(Dictionary<string,object> d) { rendering=true; try { RenderStatus(d); Error(Data.Text(d,"error","")); RenderOverview(d); UI.Replace(saveRoot,Data.Text(d,"save_root","")); startup.SelectedIndex=Data.Text(d,"startup_surface","native")=="native" ? 0 : 1; slot.SelectedIndex=(int)Math.Max(0,Math.Min(6,Data.Number(d,"slot"))); top.IsChecked=Data.Flag(d,"topmost"); if(!attached) Topmost=top.IsChecked==true; if(Host.Settings!=null && Host.Settings.Connection!=null) Host.Settings.Connection.IsEnabled=!Data.Flag(d,"io_busy");
            RenderFloor(Data.Object(d,"floor_guide"));
            RenderUpdates(Data.Object(d,"update"));
        } finally { rendering=false; QueueBriefFit(); } }
    }
    sealed class NativeOwner : Forms.IWin32Window { readonly IntPtr hwnd; public NativeOwner(IntPtr value) { hwnd=value; } public IntPtr Handle { get { return hwnd; } } }
}
