using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Web.Script.Serialization;

namespace Denghuo.Native {
    // Raw text is never parsed by the presentation; hidden fields survive structural edits.
    sealed class FieldEditor : StackPanel {
        readonly Dictionary<string,FrameworkElement> controls = new Dictionary<string,FrameworkElement>();
        readonly Dictionary<string,TextBlock> hints = new Dictionary<string,TextBlock>();
        readonly Dictionary<string,bool> expanded = new Dictionary<string,bool>();
        readonly StackPanel helpBody = new StackPanel();
        Expander helpDetails;
        Dictionary<string,object> values = new Dictionary<string,object>();
        string signature = "";
        bool rendering;
        public Action<string,bool> Changed;
        public Action Submit;
        public void SetMetadata(string name,string note) { rendering=true; try { values["name"]=name; values["note"]=note; foreach(string key in new[]{"name","note"}) { FrameworkElement control; if(controls.TryGetValue(key,out control) && control is TextBox) UI.Replace((TextBox)control,key=="name" ? name : note); } } finally { rendering=false; } }
        public Dictionary<string,object> Raw() { var raw=new Dictionary<string,object>(values); foreach(var pair in controls) { var text=pair.Value as TextBox; var combo=pair.Value as ComboBox; var multi=pair.Value as StackPanel; if(text!=null) raw[pair.Key]=text.Text; else if(combo!=null) { var choice=combo.SelectedItem as Choice; raw[pair.Key]=choice==null ? "" : choice.Id; } else if(multi!=null) { var selected=new List<string>(); foreach(CheckBox check in multi.Children) if(check.IsChecked==true) selected.Add((string)check.Tag); raw[pair.Key]=String.Join("|",selected.ToArray()); } } return raw; }
        void Edited(string key,bool structural) { if(rendering) return; values=Raw(); if(Changed!=null) Changed(key,structural); }
        public void Render(object[] fields,Dictionary<string,object> raw,bool numeric=false) {
            rendering=true;
            try {
                values=new Dictionary<string,object>(raw);
                var shape=new List<string>();
                var serializer=new JavaScriptSerializer();
                foreach(object item in fields) {
                    var spec=(Dictionary<string,object>)item;
                    string key=Data.Text(spec,"key","");
                    string choices=spec.ContainsKey("options_id")
                        ? Data.Text(spec,"options_id","")+Data.Text(spec,"options_version","")
                        : serializer.Serialize(Data.Array(spec,"choices"));
                    shape.Add(key+Data.Text(spec,"label","")+Data.Text(spec,"section","")+choices);
                    if(!values.ContainsKey(key)) values[key]=Data.Text(spec,"raw","");
                }
                string next=String.Join("\n",shape.ToArray()); string focused=null; int caret=0; foreach(var pair in controls) if(pair.Value.IsKeyboardFocusWithin) { focused=pair.Key; var edit=pair.Value as TextBox; if(edit!=null) caret=edit.CaretIndex; }
                bool rebuild=next!=signature;
                if(rebuild) { Children.Clear(); controls.Clear(); hints.Clear(); string previous=""; StackPanel group=this; foreach(object item in fields) { var spec=(Dictionary<string,object>)item; string key=Data.Text(spec,"key",""), label=Data.Text(spec,"label",key), section=Data.Text(spec,"section",""); if(section!=previous) { previous=section; group=new StackPanel(); bool open; if(!expanded.TryGetValue(section,out open)) open=section=="选择比较对象" || section=="共同条件" || section=="共享预算" || section.StartsWith("产出目标 1 ") || fields.Length<12; var expander=UI.Section(section,group,open); string identity=section; expander.Expanded+=delegate { expanded[identity]=true; }; expander.Collapsed+=delegate { expanded[identity]=false; }; if(section.Length>0) Children.Add(expander); else { expander.Content=null; Children.Add(group); } }
                    FrameworkElement control; object[] choices=Data.Array(spec,"choices"); if(numeric && key=="corrosion_public") { choices=new object[]{Data.Map("id","1","text","游戏显示值（给范围）"),Data.Map("id","0","text","手填精确假设")}; label="酸蚀计算依据"; }
                    if(Data.Flag(spec,"multiple")) { var multi=new StackPanel(); foreach(object choice in choices) { var option=(Dictionary<string,object>)choice; string id=Data.Text(option,"id",""); if(id.Length==0) continue; var check=UI.Name(new CheckBox { Content=UI.Text(Data.Text(option,"text","")),Tag=id },label+" · "+Data.Text(option,"text","")); check.Checked+=delegate { Edited(key,false); }; check.Unchecked+=delegate { Edited(key,false); }; multi.Children.Add(check); } control=multi; }
                    else if(choices.Length>0) { var combo=UI.Combo(label); foreach(object choice in choices) { var option=(Dictionary<string,object>)choice; combo.Items.Add(new Choice(Data.Text(option,"id",""),Data.Text(option,"text",""))); } combo.SelectionChanged+=delegate { Edited(key,!numeric); }; control=combo; }
                    else { var text=UI.Edit(label,numeric ? 80 : 1200); text.TextChanged+=delegate { Edited(key,false); }; if(numeric) text.KeyDown+=delegate(object sender,KeyEventArgs e) { if(e.Key==Key.Enter && Submit!=null) { Submit(); e.Handled=true; } }; control=text; }
                    controls[key]=control; var title=UI.Text(label,12,UI.Muted); title.Margin=new Thickness(0,0,0,4); var hint=UI.Text("",11,UI.Muted); hint.Margin=new Thickness(0,4,0,0); hints[key]=hint; var field=UI.Stack(title,control,hint); field.Margin=new Thickness(0,0,0,8); if(numeric && control is TextBox) { field.Children.Clear(); control.Width=96; control.HorizontalAlignment=HorizontalAlignment.Right; var row=new DockPanel(); DockPanel.SetDock(control,Dock.Right); row.Children.Add(control); title.VerticalAlignment=VerticalAlignment.Center; title.Margin=new Thickness(0,0,8,0); row.Children.Add(title); field.Children.Add(row); field.Children.Add(hint); } group.Children.Add(field);
                } if(helpDetails!=null) helpDetails.Content=null; helpDetails=UI.Section("输入说明与来源",helpBody,expanded.ContainsKey("__help") && expanded["__help"]); helpDetails.Expanded+=delegate { expanded["__help"]=true; }; helpDetails.Collapsed+=delegate { expanded["__help"]=false; }; Children.Add(helpDetails); signature=next; }
                helpBody.Children.Clear();
                foreach(object item in fields) { var spec=(Dictionary<string,object>)item; string key=Data.Text(spec,"key",""), value=Data.Text(values,key,Data.Text(spec,"raw","")); var control=controls[key]; var text=control as TextBox; var combo=control as ComboBox; var multi=control as StackPanel;
                    if(text!=null) UI.Replace(text,value); else if(combo!=null) { int found=-1; for(int i=0;i<combo.Items.Count;i++) if(((Choice)combo.Items[i]).Id==value) found=i; if(found<0) found=combo.Items.Add(new Choice(value,"需核对的原始输入："+value)); combo.SelectedIndex=found; }
                    else if(multi!=null) { var selected=new HashSet<string>(value.Split('|')); foreach(string id in selected) { bool found=id.Length==0; foreach(CheckBox check in multi.Children) if((string)check.Tag==id) found=true; if(!found) { var check=UI.Name(new CheckBox { Content=UI.Text("需核对的原始实例："+id),Tag=id },"需核对的原始实例："+id); check.Checked+=delegate { Edited(key,false); }; check.Unchecked+=delegate { Edited(key,false); }; multi.Children.Add(check); } } foreach(CheckBox check in multi.Children) check.IsChecked=selected.Contains((string)check.Tag); }
                    string help=numeric ? Data.Text(spec,"origin","")+(key=="corrosion_public" ? " · 游戏显示值给范围；精确值仅为手填假设" : " · "+Data.Text(spec,"min","")+"–"+Data.Text(spec,"max","")) : Data.Text(spec,"help",""); hints[key].Text=help; hints[key].Visibility=help.Length>0 && (Data.Flag(spec,"help_visible") || numeric && (value.Trim().Length==0 || key=="corrosion_public")) ? Visibility.Visible : Visibility.Collapsed; control.ToolTip=help; System.Windows.Automation.AutomationProperties.SetHelpText(control,help);
                    if(help.Length>0) { var line=UI.Text(Data.Text(spec,"label",key)+" · "+help,12,UI.Muted); line.Margin=new Thickness(0,0,0,8); helpBody.Children.Add(line); }
                }
                if(helpDetails!=null) helpDetails.Visibility=helpBody.Children.Count>0 ? Visibility.Visible : Visibility.Collapsed;
                if(rebuild && focused!=null && controls.ContainsKey(focused)) { controls[focused].Focus(); var text=controls[focused] as TextBox; if(text!=null) text.CaretIndex=Math.Min(caret,text.Text.Length); }
            } finally { rendering=false; }
        }
    }

    sealed class SavedMap : FrameworkElement {
        const string MapHelp="滚轮缩放 · 拖动移动 · 点击格子 · 方向键选择";
        readonly ToolTip cellTip=new ToolTip { Content=MapHelp };
        Dictionary<string,object> data=new Dictionary<string,object>();
        readonly Dictionary<int,List<Dictionary<string,object>>> markers=new Dictionary<int,List<Dictionary<string,object>>>();
        BitmapSource terrainAtlas, waterTexture, itemAtlas;
        readonly Dictionary<int,BitmapSource> terrainFrames=new Dictionary<int,BitmapSource>();
        readonly Dictionary<string,BitmapSource> itemIcons=new Dictionary<string,BitmapSource>();
        static readonly HashSet<int> Obstacles=new HashSet<int>(new[]{0,4,12,13,23,25,26,27,28,33,34,35,36,39});
        static readonly HashSet<int> Stairs=new HashSet<int>(new[]{7,8,21,22,37});
        readonly TextBlock scaleLabel=UI.Text("100%",12,UI.Muted), cellTitle=UI.Text("点击格子查看",13,UI.Muted), cellText=UI.Text("",12,UI.Muted);
        public readonly WrapPanel Tools=new WrapPanel();
        public readonly ScrollViewer CellDetails;
        public Func<bool> CanInteract=delegate { return true; };
        double zoom=1,panX,panY;
        int selected=-1,hover=-1;
        bool pressed,dragged;
        Point start,startPan;
        string signature="";
        Dialog expanded;
        readonly bool large;
        bool Allowed { get { return IsEnabled && CanInteract(); } }
        public SavedMap(bool isLarge=false) {
            large=isLarge; Height=230; Margin=new Thickness(0,4,0,8); Focusable=true; ClipToBounds=true; Cursor=Cursors.Hand; RenderOptions.SetBitmapScalingMode(this,BitmapScalingMode.NearestNeighbor);
            UI.Name(this,"楼层地图"); ToolTip=cellTip;
            Tools.Margin=new Thickness(0,8,0,0);
            AddTool("−","缩小地图",delegate { ZoomAt(1/1.25,new Point(ActualWidth/2,ActualHeight/2)); });
            scaleLabel.Margin=new Thickness(7,5,7,0); Tools.Children.Add(scaleLabel);
            AddTool("+","放大地图",delegate { ZoomAt(1.25,new Point(ActualWidth/2,ActualHeight/2)); });
            AddTool("复位","复位地图",ResetView);
            if(!large) AddTool("大图","放大查看地图",OpenLarge);
            CellDetails=UI.Scroll(UI.Stack(cellTitle,cellText)); CellDetails.MaxHeight=130; CellDetails.Margin=new Thickness(0,0,0,8);
            SizeChanged+=delegate { ClampPan(); InvalidateVisual(); };
            // Clicking a partially visible map must not move its coordinate origin.
            RequestBringIntoView+=delegate(object sender,RequestBringIntoViewEventArgs e) { if(IsMouseOver) e.Handled=true; };
            LostMouseCapture+=delegate { pressed=false; Cursor=Cursors.Hand; };
            IsVisibleChanged+=delegate { if(!IsVisible) CancelDrag(); };
            IsEnabledChanged+=delegate { if(!IsEnabled) CancelDrag(); };
            Unloaded+=delegate { CancelDrag(); if(expanded!=null) expanded.Close(); };
            Visibility=Tools.Visibility=CellDetails.Visibility=Visibility.Collapsed;
        }
        void AddTool(string label,string name,Action action) {
            var button=UI.Button(label,delegate { if(Allowed) action(); }); button.Padding=new Thickness(6,3,6,3); button.Margin=new Thickness(0,0,4,0); button.FontSize=12;
            UI.Name(button,name); button.ToolTip=name; Tools.Children.Add(button);
        }
        public void Render(Dictionary<string,object> value) {
            string next=new JavaScriptSerializer { MaxJsonLength=524288 }.Serialize(value);
            if(next==signature) return;
            CancelDrag(); if(expanded!=null) expanded.Close(); signature=next; data=value; markers.Clear();
            var art=Data.Object(data,"art"); terrainAtlas=ReadBitmap(Data.Text(art,"atlas","")); waterTexture=ReadBitmap(Data.Text(art,"water","")); itemAtlas=ReadBitmap(Data.Text(art,"items","")); terrainFrames.Clear(); itemIcons.Clear();
            foreach(var pair in Data.Object(art,"icons")) { var icon=ReadBitmap(Convert.ToString(pair.Value)); if(icon!=null) itemIcons[pair.Key]=icon; }
            foreach(object raw in Data.Array(data,"markers")) {
                var row=raw as Dictionary<string,object>; if(row==null) continue; int pos=(int)Data.Number(row,"pos");
                if(!markers.ContainsKey(pos)) markers[pos]=new List<Dictionary<string,object>>(); markers[pos].Add(row);
            }
            bool valid=Data.Number(data,"width")>0 && Data.Number(data,"height")>0 && Data.Array(data,"tiles").Length==Data.Number(data,"width")*Data.Number(data,"height");
            Visibility=Tools.Visibility=CellDetails.Visibility=valid ? Visibility.Visible : Visibility.Collapsed;
            selected=hover=-1; cellTitle.Text="点击格子查看"; cellText.Text=""; ResetView();
        }
        static BitmapSource ReadBitmap(string value) {
            if(value.Length==0 || value.Length>100000) return null;
            try { var bytes=Convert.FromBase64String(value); using(var stream=new System.IO.MemoryStream(bytes)) { var image=new BitmapImage(); image.BeginInit(); image.CacheOption=BitmapCacheOption.OnLoad; image.StreamSource=stream; image.EndInit(); image.Freeze(); return image; } }
            catch(FormatException) { return null; } catch(System.IO.IOException) { return null; } catch(NotSupportedException) { return null; } catch(ArgumentException) { return null; } catch(InvalidOperationException) { return null; }
        }
        BitmapSource TerrainFrame(int frame) {
            if(terrainAtlas==null || frame<0 || frame>=256 || terrainAtlas.PixelWidth!=256 || terrainAtlas.PixelHeight<256) return null;
            BitmapSource result; if(terrainFrames.TryGetValue(frame,out result)) return result;
            var crop=new CroppedBitmap(terrainAtlas,new Int32Rect((frame%16)*16,(frame/16)*16,16,16)); crop.Freeze(); terrainFrames[frame]=crop; return crop;
        }
        BitmapSource MarkerImage(Dictionary<string,object> marker) {
            BitmapSource image; string key=Data.Text(marker,"icon",""); if(itemIcons.TryGetValue(key,out image)) return image;
            if(!marker.ContainsKey("sprite_frame") || itemAtlas==null || itemAtlas.PixelWidth!=256) return null;
            int frame=(int)Data.Number(marker,"sprite_frame"); if(frame<0 || frame>=256 || (frame/16+1)*16>itemAtlas.PixelHeight) return null;
            key="frame:"+frame; if(itemIcons.TryGetValue(key,out image)) return image;
            var crop=new CroppedBitmap(itemAtlas,new Int32Rect((frame%16)*16,(frame/16)*16,16,16)); crop.Freeze(); itemIcons[key]=crop; return crop;
        }
        bool Geometry(out double size,out double left,out double top) {
            int width=(int)Data.Number(data,"width"),height=(int)Data.Number(data,"height"); size=left=top=0;
            if(width<1 || height<1 || ActualWidth<=0 || ActualHeight<=0) return false;
            size=Math.Min(ActualWidth/width,ActualHeight/height)*zoom;
            left=(ActualWidth-width*size)/2+panX; top=(ActualHeight-height*size)/2+panY; return true;
        }
        void ClampPan() {
            double size,left,top; if(!Geometry(out size,out left,out top)) return;
            double limitX=Math.Max(0,(Data.Number(data,"width")*size-ActualWidth)/2),limitY=Math.Max(0,(Data.Number(data,"height")*size-ActualHeight)/2);
            panX=Math.Max(-limitX,Math.Min(limitX,panX)); panY=Math.Max(-limitY,Math.Min(limitY,panY));
        }
        public void ResetView() { CancelDrag(); cellTip.IsOpen=false; cellTip.Content=MapHelp; zoom=1; panX=panY=0; selected=hover=-1; cellTitle.Text="点击格子查看"; cellText.Text=""; UI.Name(this,"楼层地图"); scaleLabel.Text="100%"; InvalidateVisual(); }
        public void ZoomAt(double factor,Point point) {
            double size,left,top; if(!Allowed || !Geometry(out size,out left,out top)) return;
            double next=Math.Max(1,Math.Min(12,zoom*factor)),ratio=next/zoom;
            double x=(point.X-left)*ratio,y=(point.Y-top)*ratio; zoom=next;
            panX=point.X-x-(ActualWidth-Data.Number(data,"width")*size*ratio)/2;
            panY=point.Y-y-(ActualHeight-Data.Number(data,"height")*size*ratio)/2;
            ClampPan(); scaleLabel.Text=Math.Round(zoom*100)+"%"; InvalidateVisual();
        }
        int CellAt(Point point) {
            double size,left,top; if(!Geometry(out size,out left,out top)) return -1;
            int x=(int)Math.Floor((point.X-left)/size),y=(int)Math.Floor((point.Y-top)/size),width=(int)Data.Number(data,"width"),height=(int)Data.Number(data,"height");
            return x>=0 && y>=0 && x<width && y<height ? y*width+x : -1;
        }
        string Terrain(int tile) {
            if(tile<0) return "未探索";
            var names=Data.Array(data,"terrain_names"); return tile<names.Length ? Convert.ToString(names[tile]) : "未识别地形 "+tile;
        }
        string CellHeading(int pos) { int width=(int)Data.Number(data,"width"); return "("+(pos%width+1)+", "+(pos/width+1)+") · "+Terrain(Convert.ToInt32(Data.Array(data,"tiles")[pos])); }
        public void SelectCell(int pos) {
            var tiles=Data.Array(data,"tiles"); if(!Allowed || pos<0 || pos>=tiles.Length) return; selected=pos;
            cellTitle.Text=CellHeading(pos); var lines=new List<string>();
            // No object information is exposed for an unexplored cell.
            if(Convert.ToInt32(tiles[pos])>=0) {
                if(data.ContainsKey("hero") && data["hero"]!=null && Convert.ToInt32(data["hero"])==pos) lines.Add("角色保存位置");
                List<Dictionary<string,object>> rows; if(markers.TryGetValue(pos,out rows)) foreach(var row in rows) {
                    lines.Add(Data.Text(row,"name","")); foreach(object line in Data.Array(row,"lines")) lines.Add("  "+Convert.ToString(line));
                }
            }
            cellText.Text=String.Join("\n",lines.ToArray()); UI.Name(this,"楼层地图 · "+cellTitle.Text); InvalidateVisual();
        }
        void CancelDrag() { pressed=false; cellTip.IsOpen=false; if(IsMouseCaptured) ReleaseMouseCapture(); Cursor=Cursors.Hand; }
        protected override void OnMouseDown(MouseButtonEventArgs e) {
            base.OnMouseDown(e); if(e.ChangedButton!=MouseButton.Left || !Allowed) return;
            Focus(); start=e.GetPosition(this); startPan=new Point(panX,panY); dragged=false; pressed=CaptureMouse(); e.Handled=true;
        }
        protected override void OnMouseMove(MouseEventArgs e) {
            base.OnMouseMove(e); if(!Allowed) { CancelDrag(); return; } Point point=e.GetPosition(this);
            if(pressed) {
                if(e.LeftButton!=MouseButtonState.Pressed) { CancelDrag(); return; }
                var delta=point-start; if(delta.Length>4) dragged=true;
                if(dragged) { Cursor=Cursors.SizeAll; panX=startPan.X+delta.X; panY=startPan.Y+delta.Y; ClampPan(); InvalidateVisual(); } e.Handled=true;
            } else { int pos=CellAt(point); if(pos!=hover) { hover=pos; cellTip.Content=pos<0 ? MapHelp : CellHeading(pos); } }
        }
        protected override void OnMouseUp(MouseButtonEventArgs e) {
            base.OnMouseUp(e); if(e.ChangedButton!=MouseButton.Left || !pressed) return;
            bool click=!dragged; int pos=CellAt(e.GetPosition(this)); CancelDrag(); if(click) SelectCell(pos); e.Handled=true;
        }
        protected override void OnMouseWheel(MouseWheelEventArgs e) {
            base.OnMouseWheel(e); if(!Allowed) return; ZoomAt(e.Delta>0 ? 1.25 : 1/1.25,e.GetPosition(this)); e.Handled=true;
        }
        protected override void OnKeyDown(KeyEventArgs e) {
            base.OnKeyDown(e); if(!Allowed) return;
            if(e.Key==Key.Add || e.Key==Key.OemPlus) ZoomAt(1.25,new Point(ActualWidth/2,ActualHeight/2));
            else if(e.Key==Key.Subtract || e.Key==Key.OemMinus) ZoomAt(1/1.25,new Point(ActualWidth/2,ActualHeight/2));
            else if(e.Key==Key.Home) ResetView();
            else if(e.Key==Key.Left || e.Key==Key.Right || e.Key==Key.Up || e.Key==Key.Down || e.Key==Key.Enter) {
                int width=(int)Data.Number(data,"width"),height=(int)Data.Number(data,"height"); if(width<1 || height<1) return;
                int pos=selected>=0 ? selected : CellAt(new Point(ActualWidth/2,ActualHeight/2)); if(pos<0) pos=0;
                int x=pos%width,y=pos/width;
                if(e.Key==Key.Left) x=Math.Max(0,x-1); if(e.Key==Key.Right) x=Math.Min(width-1,x+1);
                if(e.Key==Key.Up) y=Math.Max(0,y-1); if(e.Key==Key.Down) y=Math.Min(height-1,y+1);
                SelectCell(y*width+x); double size,left,top;
                if(Geometry(out size,out left,out top)) { double cx=left+(x+.5)*size,cy=top+(y+.5)*size;
                    if(cx<0 || cx>ActualWidth) panX+=ActualWidth/2-cx; if(cy<0 || cy>ActualHeight) panY+=ActualHeight/2-cy; ClampPan(); InvalidateVisual(); }
            } else return; e.Handled=true;
        }
        void OpenLarge() {
            if(expanded!=null || !Allowed) return;
            var dialog=new Dialog(Window.GetWindow(this),"楼层地图",920,740); var view=new SavedMap(true); view.CanInteract=CanInteract; view.Render(data); if(selected>=0) view.SelectCell(selected);
            var selectedSnapshot=signature; dialog.Body.Children.Add(view.Tools); dialog.Body.Children.Add(view); dialog.Body.Children.Add(view.CellDetails); expanded=dialog;
            dialog.SizeChanged+=delegate { view.Height=Math.Max(140,dialog.ActualHeight/dialog.InterfaceScale-260); };
            dialog.Loaded+=delegate { view.Height=Math.Max(140,dialog.ActualHeight/dialog.InterfaceScale-260); view.Focus(); };
            dialog.Closed+=delegate { view.CancelDrag(); if(selectedSnapshot==signature && view.selected>=0) SelectCell(view.selected); expanded=null; };
            dialog.Show();
        }
        public string Description() {
            int width=(int)Data.Number(data,"width"); if(width<1) return ""; var lines=new List<string>(); var tiles=Data.Array(data,"tiles");
            for(int i=0;i<tiles.Length;i++) { int tile=Convert.ToInt32(tiles[i]); if(tile<0) continue; bool hero=data.ContainsKey("hero") && data["hero"]!=null && Convert.ToInt32(data["hero"])==i; if(!hero && (tile==1 || tile==4 || tile==20 || tile==32)) continue; lines.Add("("+(i%width+1)+", "+(i/width+1)+") · "+Terrain(tile)+(hero ? " · 角色保存位置" : "")); }
            return String.Join("\n",lines.ToArray());
        }
        protected override void OnRender(DrawingContext context) {
            double size,left,top; if(!Geometry(out size,out left,out top)) return;
            int width=(int)Data.Number(data,"width"),height=(int)Data.Number(data,"height"); var tiles=Data.Array(data,"tiles"); if(tiles.Length!=width*height) return;
            context.DrawRectangle(UI.Well,null,new Rect(0,0,ActualWidth,ActualHeight));
            int x0=Math.Max(0,(int)Math.Floor(-left/size)),y0=Math.Max(0,(int)Math.Floor(-top/size)),x1=Math.Min(width,(int)Math.Ceiling((ActualWidth-left)/size)),y1=Math.Min(height,(int)Math.Ceiling((ActualHeight-top)/size));
            var symbol=new Pen(UI.Well,Math.Max(.7,size/10)); var art=Data.Object(data,"art"); var frames=Data.Array(art,"frames");
            for(int row=y0;row<y1;row++) for(int col=x0;col<x1;col++) {
                int i=row*width+col,tile=Convert.ToInt32(tiles[i]); double x=left+col*size,y=top+row*size;
                Brush brush=tile<0 ? UI.Well : tile>39 ? UI.Unknown : tile==17 || tile==18 ? UI.Danger : tile==19 ? UI.Muted : tile==29 || tile==24 ? UI.Buff : Stairs.Contains(tile) ? UI.Gold : Obstacles.Contains(tile) ? UI.Strong : tile==5 || tile==6 || tile==16 || tile==10 || tile==31 || tile==38 ? UI.Glow : tile==2 || tile==3 || tile==15 || tile==30 ? UI.Heal : UI.Secondary;
                int frame=i<frames.Length ? Convert.ToInt32(frames[i]) : -1; var sprite=TerrainFrame(frame);
                if(frame==-2 && terrainAtlas!=null) continue;
                var bounds=new Rect(x,y,size,size);
                if(tile>=0 && sprite!=null) { if((tile==29 || tile==39) && waterTexture!=null) context.DrawImage(waterTexture,bounds); context.DrawImage(sprite,bounds); }
                else context.DrawRectangle(brush,null,new Rect(x,y,size>=4 ? size-.6 : size,size>=4 ? size-.6 : size));
                if(tile<0) continue;
                if(tile==16) context.DrawRectangle(null,new Pen(UI.Gold,Math.Max(1,size*.1)),new Rect(x+size*.18,y+size*.18,size*.6,size*.6));
                else if(tile==17 || tile==18 || tile>39) { context.DrawLine(symbol,new Point(x+size*.25,y+size*.25),new Point(x+size*.7,y+size*.7)); context.DrawLine(symbol,new Point(x+size*.7,y+size*.25),new Point(x+size*.25,y+size*.7)); }
                else if(tile==19) context.DrawRectangle(null,symbol,new Rect(x+size*.25,y+size*.25,size*.45,size*.45));
                else if(tile==24 && sprite==null) context.DrawEllipse(null,symbol,new Point(x+size*.5,y+size*.5),size*.25,size*.25);
                else if(tile==29 && sprite==null) context.DrawLine(symbol,new Point(x+size*.15,y+size*.55),new Point(x+size*.75,y+size*.55));
                else if(tile==13 && sprite==null) context.DrawLine(symbol,new Point(x+size*.2,y+size*.8),new Point(x+size*.8,y+size*.2));
                List<Dictionary<string,object>> entries; if(markers.TryGetValue(i,out entries)) foreach(var marker in entries) {
                    string kind=Data.Text(marker,"kind",""); var pen=new Pen(kind=="mob" ? UI.Warn : kind=="trap" ? UI.Danger : UI.Gold,Math.Max(1,size*.1));
                    var icon=MarkerImage(marker);
                    if(icon!=null) { double scale=size/Math.Max(icon.PixelWidth,icon.PixelHeight),w=icon.PixelWidth*scale,h=icon.PixelHeight*scale; context.DrawImage(icon,new Rect(x+(size-w)/2,y+(size-h)/2,w,h)); }
                    else if(kind=="mob") context.DrawEllipse(null,pen,new Point(x+size*.5,y+size*.5),size*.26,size*.26);
                    else context.DrawRectangle(null,pen,new Rect(x+size*.18,y+size*.18,size*.6,size*.6));
                }
                if(data.ContainsKey("hero") && data["hero"]!=null && Convert.ToInt32(data["hero"])==i) context.DrawRectangle(UI.Gold,symbol,new Rect(x+size*.33,y+size*.33,size*.3,size*.3));
            }
            if(selected>=0) context.DrawRectangle(null,new Pen(UI.Gold,2),new Rect(left+(selected%width)*size,top+(selected/width)*size,size,size));
        }
    }

    sealed class TaskPane : Grid {
        readonly Helper host; readonly string page;
        readonly FieldEditor fields=new FieldEditor();
        readonly StackPanel output=new StackPanel(), article=new StackPanel(), selector=new StackPanel();
        readonly StackPanel comparison=new StackPanel(), resultDetails=new StackPanel();
        readonly StackPanel backupSummary=new StackPanel();
        readonly StackPanel taskContext=new StackPanel();
        readonly Dictionary<string,ComboBox> quickChoices=new Dictionary<string,ComboBox>();
        readonly Dictionary<string,Button> targetControls=new Dictionary<string,Button>();
        object[] currentSpecs=new object[0];
        int knownResources, resourcePage;
        string quickSignature="", pendingEditorSection="";
        readonly TextBlock mapLegend=UI.Text("亮点：角色 · 金框：隐藏门 · 红框：陷阱\n缺少图像时，金框：物品 · 蓝圈：生物",12,UI.Muted);
        readonly TextBlock mapCoordinates=UI.Text("",12,UI.Muted);
        readonly Expander mapDetails;
        readonly SavedMap map=new SavedMap();
        readonly ScrollViewer scroll;
        readonly WrapPanel actions=new WrapPanel();
        readonly WrapPanel taskHeader=new WrapPanel();
        Button inventoryReveal;
        readonly TextBlock notice=UI.Text("",12,UI.Gold);
        readonly TextBlock receiptBrief=UI.Text("",13,UI.Gold);
        Expander receipt;
        readonly TextBlock origin=UI.Text("",12,UI.Muted);
        readonly Button mode;
        readonly Expander selection;
        readonly Expander details;
        readonly Dictionary<string,double> positions=new Dictionary<string,double>();
        readonly Dictionary<string,bool> resultDetailExpanded=new Dictionary<string,bool>();
        readonly Dictionary<string,Control> resultDetailControls=new Dictionary<string,Control>();
        readonly Dictionary<string,Control> resultItemControls=new Dictionary<string,Control>();
        readonly Dictionary<string,bool> resultItemExpanded=new Dictionary<string,bool>();
        string resultItemToken="";
        readonly Dictionary<string,Control> rowControls=new Dictionary<string,Control>();
        readonly Dictionary<string,Control> actionControls=new Dictionary<string,Control>();
        bool rendering,editing,calculated;
        long revision;
        string articleText="", rowSignature="", actionSignature="";
        Dictionary<string,object> values=new Dictionary<string,object>();
        readonly Dictionary<string,object> alchemyChanges=new Dictionary<string,object>();
        bool pendingEdit, pendingStructure;
        public bool Dirty;
        public TaskPane(Helper owner,string name) {
            host=owner; page=name; map.CanInteract=delegate { return !host.Frozen; }; Focusable=true; RowDefinitions.Add(new RowDefinition { Height=GridLength.Auto }); RowDefinitions.Add(new RowDefinition()); RowDefinitions.Add(new RowDefinition { Height=GridLength.Auto });
            mode=UI.Button("编辑条件",delegate { SetEditing(!editing); }); mode.HorizontalAlignment=HorizontalAlignment.Left; mode.Background=Brushes.Transparent; taskHeader.Children.Add(mode); if(page=="backups") { var capture=UI.Button("立即备份",delegate { if(!host.Frozen) host.Send("capture"); },true); capture.FontSize=12; taskHeader.Children.Add(capture); } if(page=="inventory") taskHeader.Children.Add(UI.Button("装备比较 ›",delegate { host.Manager.OpenPage("equipment"); })); if(page=="equipment") taskHeader.Children.Add(UI.Button("选背包装备 ›",delegate { host.Manager.OpenPage("inventory"); }));
            Children.Add(UI.Stack(origin,taskHeader));
            selection=UI.Section(page=="inventory" ? "物品" : page=="map" ? "楼层" : "历史记录",selector,true); output.Children.Add(selection); if(page=="map") output.Children.Add(article); output.Children.Add(map.Tools); output.Children.Add(map); output.Children.Add(map.CellDetails); mapDetails=UI.Section("图例与坐标",UI.Stack(mapLegend,mapCoordinates),false); output.Children.Add(mapDetails); if(page=="equipment") { output.Children.Add(comparison); details=UI.Section("完整数值与条件",article,true); output.Children.Add(details); } else if(page!="map") output.Children.Add(article); output.Children.Add(resultDetails); scroll=UI.Scroll(output); Grid.SetRow(scroll,1); Children.Add(scroll); actions.Margin=new Thickness(0,10,0,0); if(page=="backups") { receipt=UI.Section("回执详情",notice,false); output.Children.Insert(0,receipt); output.Children.Insert(0,receiptBrief); output.Children.Add(actions); } else if(page=="inventory") { output.Children.Add(notice); output.Children.Add(actions); } else { var feedback=UI.Scroll(notice); feedback.MaxHeight=64; var bottom=UI.Stack(feedback,actions); Grid.SetRow(bottom,2); Children.Add(bottom); }
            if(page=="equipment" || page=="alchemy") output.Children.Insert(0,taskContext);
            if(page=="alchemy") { output.Children.Remove(article); output.Children.Insert(0,article); }
            if(page=="backups") output.Children.Insert(0,backupSummary);
            fields.Changed=DraftChanged;
        }
        public void SetPlanMetadata(string name,string note) {
            fields.SetMetadata(name,note); values=fields.Raw();
            if(page=="alchemy") { alchemyChanges["name"]=name; alchemyChanges["note"]=note; }
            Dirty=true; ++revision; Flush();
        }
        public Dictionary<string,object> Raw() {
            // Only locally edited keys from this page may patch the full Python inventory.
            return page=="alchemy" ? new Dictionary<string,object>(alchemyChanges) : fields.Raw();
        }
        public void Flush() {
            pendingEdit=!host.Send("game_edit","page",page,"values",Raw(),"draft_revision",revision,"structure",pendingStructure);
            if(!pendingEdit) pendingStructure=false;
        }
        public void RetryEdit() { if(pendingEdit) Flush(); }
        string ModeLabel() { return editing ? calculated ? "查看结果" : "返回任务" : page=="equipment" ? "条件与预算" : page=="alchemy" ? "编辑计划条件" : "调整条件"; }
        void SetEditing(bool value) { positions[editing ? "edit" : "result"]=scroll.VerticalOffset; editing=value; mode.Content=ModeLabel(); UI.Name(mode,Convert.ToString(mode.Content)); scroll.Content=editing ? (object)fields : output; host.Manager.FitContent(); double position; scroll.ScrollToVerticalOffset(positions.TryGetValue(editing ? "edit" : "result",out position) ? position : 0); UI.Fade(scroll); }
        void OpenEditor(string section) {
            SetEditing(true);
            foreach(UIElement child in fields.Children) { var group=child as Expander; if(group!=null && System.Windows.Automation.AutomationProperties.GetName(group).StartsWith(section)) { group.IsExpanded=true; var target=group; Dispatcher.BeginInvoke(new Action(delegate { target.BringIntoView(); })); break; } }
        }
        void DraftChanged(string key,bool structural) {
            if(rendering || host.Frozen) return; ++revision; Dirty=true; values=fields.Raw();
            bool metadata=key=="name" || key=="note";
            notice.Text=metadata ? "备注或名称已修改，尚未保存" : "条件已修改，待重新计算"; notice.Visibility=Visibility.Visible;
            if(!metadata) { calculated=false; foreach(string command in new[]{"save","update"}) if(actionControls.ContainsKey(command)) { actionControls[command].IsEnabled=false; actionControls[command].ToolTip="先重新计算有效结果"; } mode.Content=ModeLabel(); UI.Name(mode,Convert.ToString(mode.Content)); articleText="条件已修改，请重新计算。原始输入已保留。"; UI.Article(article,articleText); comparison.Children.Clear(); RenderResultDetails(new object[0]); if(details!=null) details.IsExpanded=true; }
            if(page=="alchemy") alchemyChanges[key]=values[key];
            pendingStructure=pendingStructure || structural;
            Flush();
        }
        string ChoiceLabel(string key,string fallback) {
            string value=Data.Text(values,key,""); foreach(object raw in currentSpecs) { var spec=(Dictionary<string,object>)raw; if(Data.Text(spec,"key","")!=key) continue; foreach(object option in Data.Array(spec,"choices")) { var choice=(Dictionary<string,object>)option; if(Data.Text(choice,"id","")==value) return Data.Text(choice,"text",fallback); } }
            return value.Length>0 ? "需核对："+value : fallback;
        }
        void RenderTaskContext() {
            if(page=="equipment") {
                var selectedSpecs=new List<Dictionary<string,object>>(); foreach(object raw in currentSpecs) { var spec=(Dictionary<string,object>)raw; string key=Data.Text(spec,"key",""); if(key=="id_a" || key=="id_b") selectedSpecs.Add(spec); }
                // Raw changes do not recreate focused selectors; only the choice contract does.
                var shape=new List<object>(); foreach(var spec in selectedSpecs) shape.Add(Data.Map("key",Data.Text(spec,"key",""),"choices",Data.Array(spec,"choices"))); string next=new JavaScriptSerializer { MaxJsonLength=524288 }.Serialize(shape);
                if(next!=quickSignature) { taskContext.Children.Clear(); quickChoices.Clear(); var pair=new UniformGrid { Columns=2,Margin=new Thickness(0,0,0,8) };
                    foreach(var spec in selectedSpecs) { string key=Data.Text(spec,"key",""); var combo=UI.Combo("选择装备 "+(key=="id_a" ? "A" : "B")); combo.MinWidth=0; combo.FontSize=13; combo.ToolTip="选择已知装备或明确手填假设；未鉴定背包实例需主动揭示。"; foreach(object raw in Data.Array(spec,"choices")) { var choice=(Dictionary<string,object>)raw; string id=Data.Text(choice,"id",""); combo.Items.Add(new Choice(id,id.Length==0 ? "选择装备" : Data.Text(choice,"text",""))); }
                        combo.SelectionChanged+=delegate { if(rendering || host.Frozen) return; var choice=combo.SelectedItem as Choice; if(choice==null) return; values=fields.Raw(); values[key]=choice.Id; fields.Render(currentSpecs,values); DraftChanged(key,true); };
                        quickChoices[key]=combo; var body=UI.Stack(UI.Text(key=="id_a" ? "装备 A" : "装备 B",13,UI.Muted),combo); body.Margin=new Thickness(0,0,6,0); pair.Children.Add(body);
                    } taskContext.Children.Add(pair); quickSignature=next;
                }
                foreach(var item in quickChoices) { string raw=Data.Text(values,item.Key,""); int found=-1; for(int i=0;i<item.Value.Items.Count;i++) if(((Choice)item.Value.Items[i]).Id==raw) found=i; if(found<0) found=item.Value.Items.Add(new Choice(raw,"需核对的原始输入："+raw)); item.Value.SelectedIndex=found; }
            } else if(page=="alchemy") {
                var priorFocus=Keyboard.FocusedElement; var previous=new Dictionary<string,Control>(); foreach(var item in targetControls) previous[item.Key]=item.Value;
                taskContext.Children.Clear(); var nextControls=new Dictionary<string,Button>(); int targets; if(!Int32.TryParse(Data.Text(values,"targets","0"),out targets)) targets=0;
                for(int i=0;i<targets && i<64;i++) { string key="t"+i+".recipe", identity="target-"+i, section="产出目标 "+(i+1)+" ·"; Button button;
                    if(!targetControls.TryGetValue(identity,out button)) button=UI.Button("",delegate { if(!host.Frozen) OpenEditor(section); });
                    string label=calculated ? "编辑目标"+(targets>1 ? " "+(i+1) : "")+" ›" : (targets>1 ? (i+1)+". " : "目标 · ")+ChoiceLabel(key,"尚未选择配方")+" ×"+Data.Text(values,"t"+i+".quantity","")+" ›";
                    button.Content=UI.Text(label,14); UI.Name(button,(calculated ? "" : "编辑")+label.TrimEnd(' ','›')); button.Background=Brushes.Transparent; button.HorizontalContentAlignment=HorizontalAlignment.Left; button.Padding=new Thickness(0,5,6,5); taskContext.Children.Add(button); nextControls[identity]=button;
                }
                if(targets==0) taskContext.Children.Add(UI.Text("尚无目标 · 点击增加目标",14,UI.Gold));
                int resources; if(!Int32.TryParse(Data.Text(values,"resources","0"),out resources)) resources=0; int known=knownResources;
                string stock=resources==0 && Data.Text(values,"energy_origin","")!="known" ? "未带入库存" : known==resources ? "已知库存 "+known+" 项" : "已知库存 "+known+" 项 · 手填 "+(resources-known)+" 项";
                string energy=Data.Text(values,"energy",""); string budget=energy.Trim().Length==0 ? "能量未确认" : (Data.Text(values,"energy_origin","")=="known" ? "已知能量 " : "手填能量 ")+energy;
                taskContext.Children.Add(UI.Text(stock+" · "+budget+(resources>0 ? " · 库存第 "+resourcePage+" 页" : ""),13,UI.Muted)); taskContext.Margin=new Thickness(0,0,0,10);
                targetControls.Clear(); var retained=new Dictionary<string,Control>(); foreach(var item in nextControls) { targetControls[item.Key]=item.Value; retained[item.Key]=item.Value; } host.Manager.RebindTaskFocus(page,previous,retained,this,priorFocus);
            }
        }
        void RenderFloorItems(StackPanel body, Dictionary<string,object> detail) {
            string token=Data.Text(detail,"token","");
            if(token!=resultItemToken) { resultItemExpanded.Clear(); resultItemToken=token; }
            body.Children.Clear(); resultItemControls.Clear();
            foreach(object raw in Data.Array(detail,"items")) {
                var item=(Dictionary<string,object>)raw; string id=Data.Text(item,"id",""), label=Data.Text(item,"summary","");
                var content=new StackPanel(); UI.Article(content,Data.Text(item,"text",""));
                var button=UI.Button("查看物品数值",delegate { if(!host.Frozen) host.Send("game_action","page","map","command","map_item_reference","id",id,"token",token); });
                button.IsEnabled=Data.Flag(item,"can_reference");
                if(!button.IsEnabled) { button.Content="暂无数值资料"; button.ToolTip="可展开阅读已保存的属性与说明"; }
                content.Children.Add(button); resultItemControls[id+"/numeric"]=button;
                bool expanded; resultItemExpanded.TryGetValue(id,out expanded);
                var section=UI.Section(label,content,expanded); section.Header=UI.ImageRow(label+"\n"+Data.Text(item,"location",""),Data.Object(item,"artwork"),false,true);
                section.Expanded+=delegate { resultItemExpanded[id]=true; };
                section.Collapsed+=delegate { resultItemExpanded[id]=false; };
                UI.Name(section,label+" · "+Data.Text(item,"location",""));
                resultItemControls[id+"/details"]=section; body.Children.Add(section);
            }
            if(!Data.Flag(detail,"previous") && !Data.Flag(detail,"next")) return;
            var navigation=new WrapPanel { Margin=new Thickness(0,8,0,0) };
            foreach(string direction in new[]{"previous","next"}) {
                string command="map_items_"+direction;
                var button=UI.Button(direction=="previous" ? "上一页" : "下一页",delegate { if(!host.Frozen) host.Send("game_action","page","map","command",command,"token",token); });
                button.IsEnabled=Data.Flag(detail,direction); navigation.Children.Add(button); resultItemControls[command]=button;
            }
            navigation.Children.Add(UI.Text(Data.Text(detail,"range",""),12,UI.Muted)); body.Children.Add(navigation);
        }
        void RenderResultDetails(object[] rows) {
            var priorFocus=Keyboard.FocusedElement;
            var previous=new Dictionary<string,Control>(resultDetailControls);
            foreach(var item in resultItemControls) previous[item.Key]=item.Value;
            resultDetailControls.Clear(); int index=0; bool hasItems=false;
            foreach(object raw in rows) {
                var extra=raw as Dictionary<string,object>; if(extra==null) continue;
                string identity=Data.Text(extra,"id","detail-"+index), title=Data.Text(extra,"title","详细记录"), text=Data.Text(extra,"text","");
                Control retained; Expander section;
                if(previous.TryGetValue(identity,out retained)) section=(Expander)retained;
                else {
                    bool expanded; if(!resultDetailExpanded.TryGetValue(identity,out expanded)) expanded=Data.Flag(extra,"expanded");
                    section=UI.Section(title,new StackPanel(),expanded);
                    section.Expanded+=delegate { resultDetailExpanded[identity]=true; };
                    section.Collapsed+=delegate { resultDetailExpanded[identity]=false; };
                }
                if(System.Windows.Automation.AutomationProperties.GetName(section)!=title) { section.Header=UI.Text(title,13,UI.Gold); UI.Name(section,title); }
                bool items=identity=="map_items"; hasItems=hasItems || items;
                string signature=items ? new JavaScriptSerializer { MaxJsonLength=524288 }.Serialize(extra) : text;
                if(!Object.Equals(section.Tag,signature)) {
                    if(items) RenderFloorItems((StackPanel)section.Content,extra);
                    else UI.Article((StackPanel)section.Content,text);
                    section.Tag=signature;
                }
                // Keep the actual header ToggleButton across ordinary source refreshes.
                if(resultDetails.Children.IndexOf(section)!=index) { resultDetails.Children.Remove(section); resultDetails.Children.Insert(index,section); }
                resultDetailControls[identity]=section; index++;
            }
            while(resultDetails.Children.Count>index) resultDetails.Children.RemoveAt(index);
            if(!hasItems) { resultItemControls.Clear(); resultItemExpanded.Clear(); resultItemToken=""; }
            var retainedControls=new Dictionary<string,Control>(resultDetailControls);
            foreach(var item in resultItemControls) retainedControls[item.Key]=item.Value;
            host.Manager.RebindTaskFocus(page,previous,retainedControls,this,priorFocus);
        }
        void RenderComparison(Dictionary<string,object> data) {
            comparison.Children.Clear(); var choices=Data.Array(data,"choices"); var planning=Data.Object(data,"planning");
            string detailLabel=planning.Count>0 ? "完整比较与预算" : "完整数值与条件"; details.Header=UI.Text(detailLabel,13,UI.Gold); UI.Name(details,detailLabel);
            details.Visibility=calculated ? Visibility.Visible : Visibility.Collapsed; details.IsExpanded=choices.Length!=2; if(choices.Length!=2) return;
            var identities=new UniformGrid { Columns=2, Margin=new Thickness(0,0,0,6) };
            for(int i=0;i<choices.Length;i++) {
                var choice=(Dictionary<string,object>)choices[i];
                var identity=new DockPanel { Margin=new Thickness(0,0,6,0) };
                string side=i==0 ? "a" : "b"; var parameters=Data.Object(data,"params");
                bool cursed=Data.Text(parameters,"curse_"+side,"unknown")=="1";
                long level=Data.Text(parameters,"level_known_"+side,"0")=="1" ? Data.Number(choice,"level") : 0;
                var picture=UI.Artwork(Data.Object(choice,"artwork"),28,cursed,level); DockPanel.SetDock(picture,Dock.Left); identity.Children.Add(picture);
                var name=UI.Text((i==0 ? "A · " : "B · ")+Data.Text(choice,"summary_name",Data.Text(choice,"name","")),13); name.FontWeight=FontWeights.SemiBold; name.VerticalAlignment=VerticalAlignment.Center; identity.Children.Add(name); identities.Children.Add(identity);
            }
            comparison.Children.Add(identities);
            string context=Data.Text(data,"summary_context",""); if(context.Length>0) comparison.Children.Add(UI.Text(context,12,UI.Gold));
            var branches=Data.Array(data,"summary_branches");
            if(branches.Length==0) comparison.Children.Add(UI.Text("基础参考 · 当前 → 升级一次",12,UI.Muted));
            else foreach(object branch in branches) comparison.Children.Add(UI.Text(Convert.ToString(branch),12,UI.Gold));
            var primary=new List<Dictionary<string,object>>();
            foreach(object item in Data.Array(data,"summary_rows")) primary.Add((Dictionary<string,object>)item);
            var grid=new Grid { Margin=new Thickness(0,4,0,8) }; grid.ColumnDefinitions.Add(new ColumnDefinition { Width=new GridLength(1.1,GridUnitType.Star) }); grid.ColumnDefinitions.Add(new ColumnDefinition()); grid.ColumnDefinitions.Add(new ColumnDefinition());
            int row=0; foreach(var metric in primary) {
                var fullCells=Data.Array(metric,"values"); if(fullCells.Length!=4) continue; var cells=Data.Array(metric,"display_values"); if(cells.Length!=4) cells=fullCells;
                grid.RowDefinitions.Add(new RowDefinition { Height=GridLength.Auto }); string unit=Data.Text(metric,"unit","");
                var label=UI.Text(Data.Text(metric,"label","")+(unit.Length>0 ? " · "+unit : ""),12,UI.Muted); label.Margin=new Thickness(0,5,6,5); Grid.SetRow(label,row); grid.Children.Add(label);
                for(int i=0;i<2;i++) {
                    string current=Convert.ToString(cells[i*2]), upgraded=Convert.ToString(cells[i*2+1]);
                    string fullCurrent=Convert.ToString(fullCells[i*2]), fullUpgraded=Convert.ToString(fullCells[i*2+1]);
                    var value=new WrapPanel(); var before=UI.Text(current,13); before.TextWrapping=TextWrapping.NoWrap; value.Children.Add(before);
                    if(fullCurrent!=fullUpgraded) { string prefix="→"; foreach(string branch in upgraded.Split(new[]{" / "},StringSplitOptions.None)) { var after=UI.Text(prefix+branch,13); after.TextWrapping=TextWrapping.NoWrap; value.Children.Add(after); prefix="/"; } }
                    value.VerticalAlignment=VerticalAlignment.Top; value.Margin=new Thickness(0,5,5,5);
                    string fullValue=fullCurrent==fullUpgraded ? fullCurrent : fullCurrent+"→"+fullUpgraded;
                    Grid.SetRow(value,row); Grid.SetColumn(value,i+1); value.ToolTip=fullValue+" "+unit+"\n"+Data.Text(metric,"condition","");
                    UI.Name(value,(i==0 ? "A " : "B ")+Data.Text(metric,"label","")+" "+fullValue+" "+unit); grid.Children.Add(value);
                }
                row++;
            }
            comparison.Children.Add(grid);
            foreach(object note in Data.Array(data,"summary_notes")) comparison.Children.Add(UI.Text(Convert.ToString(note),12,UI.Gold));
        }
        public void Render(Dictionary<string,object> d) {
            long acknowledged=Data.Number(d,"draft_revision");
            if(acknowledged<revision) return;
            alchemyChanges.Clear();
            rendering=true;
            try {
                revision=acknowledged; Dirty=Data.Flag(d,"dirty"); calculated=Data.Flag(d,"calculated");
                values=new Dictionary<string,object>(Data.Object(d,"raw"));
                var taskSource=Data.Object(d,"task_source"); origin.Text=Data.Text(taskSource,"brief","");
                origin.Foreground=Data.Flag(taskSource,"stale") ? UI.Gold : UI.Muted;
                origin.ToolTip=Data.Text(taskSource,"detail",""); origin.Visibility=origin.Text.Length>0 ? Visibility.Visible : Visibility.Collapsed;
                UI.Name(origin,"任务条件来源 · "+origin.Text); object[] specs=Data.Array(d,"fields"); bool first=fields.Children.Count==0; currentSpecs=specs; fields.Render(specs,values); mode.Visibility=specs.Length>0 ? Visibility.Visible : Visibility.Collapsed; if(first && specs.Length>0 && page!="equipment" && page!="alchemy") SetEditing(true); mode.Content=ModeLabel(); UI.Name(mode,Convert.ToString(mode.Content));
                knownResources=(int)Data.Number(d,"known_resources"); resourcePage=(int)Data.Number(d,"resource_page");
                RenderTaskContext(); taskContext.Visibility=specs.Length>0 ? Visibility.Visible : Visibility.Collapsed;
                if(page=="equipment") { int desired=calculated ? 0 : 1; if(output.Children.IndexOf(comparison)!=desired) { output.Children.Remove(comparison); output.Children.Insert(desired,comparison); } }
                string text=Data.Text(d,"text",""); if(page=="alchemy" && !calculated && text=="填写条件后计算。") text=""; if(text!=articleText) { articleText=text; UI.IllustratedArticle(article,text,Data.Object(d,"artwork"),page=="inventory"); if(page=="equipment") RenderComparison(Data.Object(d,"comparison")); }
                if(page=="backups") {
                    var summary=Data.Object(d,"backup_summary"); backupSummary.Children.Clear();
                    string heading=Data.Text(summary,"heading",""), target=Data.Text(summary,"target",""), warning=Data.Text(summary,"warning","");
                    backupSummary.Visibility=heading.Length>0 ? Visibility.Visible : Visibility.Collapsed;
                    article.Visibility=heading.Length>0 ? Visibility.Collapsed : Visibility.Visible;
                    if(heading.Length>0) {
                        var label=UI.Text(heading,13,UI.Muted); label.TextWrapping=TextWrapping.NoWrap; label.TextTrimming=TextTrimming.CharacterEllipsis; label.ToolTip=heading; System.Windows.Automation.AutomationProperties.SetHelpText(label,heading); backupSummary.Children.Add(label);
                        backupSummary.Children.Add(UI.Text(Data.Text(summary,"saved","保存时间未记录"),11,UI.Muted));
                        string current=Data.Text(summary,"current",""); if(current.Length>0) backupSummary.Children.Add(UI.Text(current,12,UI.Muted));
                        var progress=UI.Text(target,12); progress.Margin=new Thickness(0,2,0,4); backupSummary.Children.Add(progress);
                        if(warning.Length>0) backupSummary.Children.Add(UI.Text(warning,12,UI.Gold));
                    }
                }
                RenderResultDetails(Data.Array(d,"result_details"));
                map.Render(Data.Object(d,"map")); mapLegend.Visibility=mapDetails.Visibility=map.Visibility; mapCoordinates.Text=map.Description(); var rows=Data.Array(d,"rows");  string next=new JavaScriptSerializer { MaxJsonLength=524288 }.Serialize(rows)+Data.Text(d,"selected",""); if(next!=rowSignature) { bool firstRows=rowSignature.Length==0; var priorRowFocus=Keyboard.FocusedElement; var previousRows=new Dictionary<string,Control>(rowControls); rowControls.Clear(); selector.Children.Clear(); foreach(object item in rows) { var row=(Dictionary<string,object>)item; string id=Data.Text(row,"id",""), token=Data.Text(row,"token",""); var button=UI.Button("",delegate { if(!host.Frozen) { host.Send("game_select","page",page,"id",id,"token",token); selection.IsExpanded=false; } }); string caption=Data.Text(row,"summary",Data.Text(row,"text","")); var rowBody=new DockPanel(); var chevron=UI.Text("›",17,UI.Muted); chevron.VerticalAlignment=VerticalAlignment.Center; chevron.Margin=new Thickness(6,0,0,0); DockPanel.SetDock(chevron,Dock.Right); rowBody.Children.Add(chevron); rowBody.Children.Add(UI.ImageRow(caption,Data.Object(row,"artwork"),false,page=="inventory")); button.Content=rowBody; UI.Name(button,caption); button.HorizontalContentAlignment=HorizontalAlignment.Stretch; button.Margin=new Thickness(0); button.Padding=new Thickness(4,4,6,4); button.Background=id==Data.Text(d,"selected","") ? UI.Panel : Brushes.Transparent; button.BorderBrush=UI.Line; button.BorderThickness=new Thickness(0); selector.Children.Add(button); rowControls[id]=button; } host.Manager.RebindTaskFocus(page,previousRows,rowControls,this,priorRowFocus); rowSignature=next; if(firstRows && Data.Text(d,"selected","").Length>0) selection.IsExpanded=false; } selection.Visibility=rows.Length>0 ? Visibility.Visible : Visibility.Collapsed;
                notice.Text=Data.Text(d,"notice",""); if(notice.Text.Length==0 && Dirty && specs.Length>0) notice.Text=calculated ? "有未保存的修改" : "条件已修改，待重新计算"; notice.Visibility=notice.Text.Length>0 ? Visibility.Visible : Visibility.Collapsed; if(receipt!=null) { receipt.Visibility=receiptBrief.Visibility=notice.Visibility; receiptBrief.Text=Data.Text(d,"notice_brief","操作回执"); }
                string nextActions=new JavaScriptSerializer().Serialize(Data.Array(d,"actions"))+"/"+(Data.Text(d,"selected","").Length>0);
                if(nextActions!=actionSignature) { var priorFocus=Keyboard.FocusedElement; var previousControls=new Dictionary<string,Control>(actionControls); actions.Children.Clear(); if(inventoryReveal!=null) { taskHeader.Children.Remove(inventoryReveal); inventoryReveal=null; } actionControls.Clear(); var extras=new List<MenuItem>(); Button more=null;
                string primaryCommand=page=="inventory" ? "reference" : page=="backups" ? "backup_preview" : page=="map" ? "map_reveal" : "calculate";
                if(page=="inventory") foreach(object item in Data.Array(d,"actions")) if(Data.Text((Dictionary<string,object>)item,"id","")=="reveal") primaryCommand="reveal";
                if(page=="backups") foreach(object item in Data.Array(d,"actions")) if(Data.Text((Dictionary<string,object>)item,"id","")=="backup_confirm") primaryCommand="backup_confirm";
                var orderedActions=new List<object>(Data.Array(d,"actions"));
                if(page=="alchemy") { orderedActions.Clear(); foreach(string id in new[]{"calculate","import","add_target","undo","save","update"}) foreach(object item in Data.Array(d,"actions")) if(Data.Text((Dictionary<string,object>)item,"id","")==id) orderedActions.Add(item); foreach(object item in Data.Array(d,"actions")) { string id=Data.Text((Dictionary<string,object>)item,"id",""); if(id!="calculate" && id!="import" && id!="add_target" && id!="undo" && id!="save" && id!="update") orderedActions.Add(item); } }
                foreach(object item in orderedActions) {
                    var action=(Dictionary<string,object>)item; string command=Data.Text(action,"id","");
                    Action clicked=delegate { if(host.Frozen) return; if(page=="alchemy" && (command=="add_target" || command=="add_resource" || command=="add_path")) { string count=command=="add_target" ? "targets" : command=="add_resource" ? "resources" : "paths"; int index; Int32.TryParse(Data.Text(values,count,"0"),out index); pendingEditorSection=(command=="add_target" ? "产出目标 " : command=="add_resource" ? "独立库存 " : "明确指定前置生产路径 ")+(index+1)+(command=="add_target" || command=="add_resource" ? " ·" : ""); } Flush(); host.Send("game_action","page",page,"command",command=="save" ? "name_plan" : command,"values",Raw(),"draft_revision",revision,"settings_revision",Data.Text(action,"settings_revision","")); };
                    string label=Data.Text(action,"text",""), reason=Data.Text(action,"reason",""); bool disabled=Data.Flag(action,"disabled"); bool allReveal=command=="enable_all_reveal" || command=="disable_all_reveal"; if(page=="inventory" && Data.Text(d,"selected","").Length==0 && !allReveal) continue;
                    if(page=="backups" && command=="backup_preview" && Data.Array(d,"rows").Length==0) continue;
                    if(page=="map" && command=="map_hide" && !Data.Flag(d,"map_revealed")) continue;
                    bool direct=command==primaryCommand || page=="inventory" && (allReveal || command=="reference" || command=="hide_reveal") || page=="map" && (command=="reload" || command=="map_hide") || page=="backups" && command=="reload" || page=="inventory" && (command=="equip_a" || command=="equip_b") || page=="alchemy" && (command=="add_target" || command=="import" || command=="resources_previous" || command=="resources_next");
                    if(page=="alchemy" && command=="import") label="带入库存";
                    if(command=="calculate" && page=="equipment") label="比较装备";
                    if(command=="calculate" && page=="alchemy") label="计算";
                    if(direct) { string caption=page=="inventory" ? command=="reference" ? label : command=="reveal" ? "揭示身份与属性" : command=="hide_reveal" ? "收起揭示" : command=="equip_a" ? "加入 A" : command=="equip_b" ? "加入 B" : label : label; var button=UI.Button(caption,clicked,command==primaryCommand); UI.Name(button,label); button.FontSize=12; button.Padding=new Thickness(9,4,9,4); button.MinHeight=30; button.IsEnabled=!disabled; string help=reason.Length>0 ? reason : allReveal ? "切换全局物品揭示，也影响完整面板；不会改变游戏存档。" : command=="import" && page=="alchemy" ? "主动替换当前库存与能量；保留目标。未知身份与未确认状态不猜测，可撤回。" : ""; if(help.Length>0) { button.ToolTip=help; System.Windows.Controls.ToolTipService.SetShowOnDisabled(button,true); System.Windows.Automation.AutomationProperties.SetHelpText(button,help); } if(allReveal && page=="inventory") { taskHeader.Children.Add(button); inventoryReveal=button; } else actions.Children.Add(button); actionControls[command]=button; }
                    else if(!(page=="inventory" && Data.Text(d,"selected","").Length==0)) { var menuItem=UI.Item(label,clicked,!disabled); if(reason.Length>0) { menuItem.ToolTip=reason; System.Windows.Controls.ToolTipService.SetShowOnDisabled(menuItem,true); System.Windows.Automation.AutomationProperties.SetHelpText(menuItem,reason); } extras.Add(menuItem); actionControls[command]=menuItem; }
                }
                if(extras.Count>0) { string extraLabel=page=="alchemy" ? "计划操作" : page=="inventory" ? "更多操作 ▾" : "更多操作 ▾"; more=UI.Button(extraLabel,delegate { UI.Menu(more,extras.ToArray()); }); if(page=="alchemy") { more.Padding=new Thickness(10,6,10,6); more.MinHeight=30; more.ToolTip="移除目标、增减独立库存与前置路径"; } actions.Children.Add(more); actionControls["__more"]=more; }
                host.Manager.RebindTaskFocus(page,previousControls,actionControls,this,priorFocus); actionSignature=nextActions; }
                if(Data.Flag(d,"focus_result")) { SetEditing(false); scroll.ScrollToTop(); }
                if(pendingEditorSection.Length>0) { string section=pendingEditorSection; foreach(UIElement child in fields.Children) { var group=child as Expander; if(group!=null && System.Windows.Automation.AutomationProperties.GetName(group).StartsWith(section)) { pendingEditorSection=""; OpenEditor(section); break; } } }
            } finally { rendering=false; }
        }
    }

    sealed class LookupForm : Grid {
        readonly Helper Host;
        readonly TextBox search=UI.Edit("搜索物品、敌人或技能",200), note=UI.Edit("用户用途或假设备注",1200);
        readonly TextBlock searchHint=UI.Text("搜索名称、别名或用途",13,UI.Muted);
        readonly Button clearSearch;
        readonly ComboBox category=UI.Combo("图鉴分类");
        readonly TextBlock listing=UI.Text("",12,UI.Muted);
        readonly FieldEditor fields=new FieldEditor();
        readonly StackPanel article=new StackPanel(), candidates=new StackPanel(), parameterBody=new StackPanel();
        readonly TextBlock editingEntry=UI.Text("",14,UI.Gold);
        readonly StackPanel searchHeader=new StackPanel();
        readonly DockPanel readingHeader=new DockPanel();
        readonly WrapPanel bottom=new WrapPanel();
        readonly ScrollViewer scroll;
        readonly TextBlock feedback=UI.Text("",13,UI.Gold), headerReceipt=UI.Text("",13,UI.Gold);
        readonly Button back, primary, saveCalculation, more, moreResults, previousResults, pinned, resume;
        readonly WrapPanel resultPages;
        readonly TextBlock scopeSource=UI.Text("",12,UI.Muted);
        readonly List<Button> resultButtons=new List<Button>();
        readonly Dictionary<string,double> positions=new Dictionary<string,double>();
        readonly Dictionary<string,bool> openedSections=new Dictionary<string,bool>();
        readonly Dictionary<string,Expander> articleSections=new Dictionary<string,Expander>();
        readonly Dictionary<string,Control> articleLinks=new Dictionary<string,Control>();
                Dictionary<string,object> state=new Dictionary<string,object>();
        bool rendering,changed;
        string mode="search", rowsSignature="", articleSignature="", entry="";
        long draftRevision;
        public bool Dirty;
        public UIElement Editable { get { return this; } }

        public LookupForm(Helper host) {
            Host=host;
            RowDefinitions.Add(new RowDefinition { Height=GridLength.Auto });
            RowDefinitions.Add(new RowDefinition());
            RowDefinitions.Add(new RowDefinition { Height=GridLength.Auto });
            search.ToolTip="搜索名称、别名或用途 · ↓进入结果 · Enter打开首项；近似建议需选择";
            var searchLine=new Grid { Margin=new Thickness(0,0,0,8) };
            search.Padding=new Thickness(10,3,38,3); search.Height=30; searchLine.Children.Add(search);
            searchHint.IsHitTestVisible=false; searchHint.VerticalAlignment=VerticalAlignment.Center; searchHint.Margin=new Thickness(12,0,42,0); searchHint.TextWrapping=TextWrapping.NoWrap; searchHint.TextTrimming=TextTrimming.CharacterEllipsis; searchLine.Children.Add(searchHint);
            clearSearch=UI.Button("×",delegate { if(!Host.Frozen) { search.Clear(); search.Focus(); } }); UI.Name(clearSearch,"清空搜索"); clearSearch.ToolTip="清空搜索";
            clearSearch.FontSize=20; clearSearch.Width=30; clearSearch.MinHeight=30; clearSearch.Height=30; clearSearch.Padding=new Thickness(0); clearSearch.Margin=new Thickness(0,0,5,0); clearSearch.HorizontalAlignment=HorizontalAlignment.Right; clearSearch.VerticalAlignment=VerticalAlignment.Center; clearSearch.Background=Brushes.Transparent; clearSearch.BorderThickness=new Thickness(0); clearSearch.Visibility=Visibility.Collapsed; searchLine.Children.Add(clearSearch);
            searchHeader.Children.Add(searchLine);
            var browseLine=new DockPanel { Margin=new Thickness(0,0,0,8) };
            category.MinHeight=30; category.MinWidth=95; category.MaxWidth=165;
            category.SelectionChanged+=delegate { if(!rendering && !Host.Frozen && category.SelectedItem!=null) Host.Send("browse","surface","lookup","category",Convert.ToString(category.SelectedItem)); };
            DockPanel.SetDock(category,Dock.Left); browseLine.Children.Add(category);
            var all=UI.Button("全部",delegate { if(!Host.Frozen) { FlushEdit(); Host.Send("browse","surface","lookup","category","全部"); search.Focus(); } });
            all.Background=Brushes.Transparent; all.Padding=new Thickness(10,4,10,4); all.Margin=new Thickness(6,0,0,0); UI.Name(all,"浏览全部图鉴"); DockPanel.SetDock(all,Dock.Right);
            listing.HorizontalAlignment=HorizontalAlignment.Right; listing.VerticalAlignment=VerticalAlignment.Center; listing.Margin=new Thickness(10,0,0,0); browseLine.Children.Add(listing); searchHeader.Children.Add(browseLine);
            scopeSource.Margin=new Thickness(0,0,0,6); scopeSource.Visibility=Visibility.Collapsed; searchHeader.Children.Add(scopeSource);
            pinned=UI.Button("查看固定参考 ›",delegate { FlushEdit(); Host.Send("view_pin","surface","lookup"); }); pinned.Visibility=Visibility.Collapsed; pinned.HorizontalAlignment=HorizontalAlignment.Left; searchHeader.Children.Add(pinned);
            resume=UI.Button("继续查看 ›",delegate { if(!Host.Frozen && Data.Text(state,"entry_id","").Length>0) SetMode(Data.Flag(state,"needs_calculation") ? "edit" : "result"); }); resume.Background=Brushes.Transparent; resume.Foreground=UI.Gold; resume.HorizontalAlignment=HorizontalAlignment.Left; resume.Padding=new Thickness(0,3,5,3); resume.Visibility=Visibility.Collapsed; searchHeader.Children.Add(resume);
            Children.Add(searchHeader);
            back=UI.Button("‹ 图鉴",delegate { if(mode=="edit") SetMode("result"); else { SetMode("search"); search.Focus(); } });
            more=UI.Button("···",ShowActions); UI.Name(more,"条目操作"); more.ToolTip="收藏、固定与方案"; more.MinWidth=34; more.FontSize=18;
            foreach(var button in new[]{back,more}) { button.MinHeight=28; button.Padding=new Thickness(8,3,8,3); button.Margin=new Thickness(0,0,6,4); }
            back.Background=more.Background=Brushes.Transparent; back.HorizontalAlignment=HorizontalAlignment.Left;
            DockPanel.SetDock(more,Dock.Right); DockPanel.SetDock(back,Dock.Left); readingHeader.Children.Add(more); readingHeader.Children.Add(back); headerReceipt.VerticalAlignment=VerticalAlignment.Center; headerReceipt.Margin=new Thickness(4,0,8,4); headerReceipt.TextWrapping=TextWrapping.NoWrap; headerReceipt.TextTrimming=TextTrimming.CharacterEllipsis; headerReceipt.Visibility=Visibility.Collapsed; readingHeader.Children.Add(headerReceipt); readingHeader.Visibility=Visibility.Collapsed; Children.Add(readingHeader);
            moreResults=UI.Button("浏览全部资料",delegate { if(!Host.Frozen) { FlushEdit(); Host.Send("more","surface","lookup"); } });
            previousResults=UI.Button("上一页",delegate { if(!Host.Frozen) { FlushEdit(); Host.Send("previous_results","surface","lookup"); } });
            resultPages=UI.Buttons(previousResults,moreResults);
            scroll=UI.Scroll(candidates); Grid.SetRow(scroll,1); Children.Add(scroll);
            primary=UI.Button("调整条件",delegate { if(mode=="edit") Calculate(); else { SetMode("edit"); fields.MoveFocus(new TraversalRequest(FocusNavigationDirection.First)); } },true);
            saveCalculation=UI.Button("保存这次计算…",delegate { FlushEdit(); Host.Send("save_plan","surface","lookup"); });
            bottom.Children.Add(primary); bottom.Children.Add(saveCalculation); bottom.Margin=new Thickness(0,8,0,0); var footer=UI.Stack(feedback,bottom); Grid.SetRow(footer,2); Children.Add(footer); bottom.Visibility=Visibility.Collapsed; feedback.Visibility=Visibility.Collapsed;
            fields.Submit=Calculate; fields.Changed=delegate { Edited(); };
            note.AcceptsReturn=true; note.MinHeight=80; note.TextWrapping=TextWrapping.Wrap; note.TextChanged+=delegate { Edited(false); };
            editingEntry.FontWeight=FontWeights.SemiBold; editingEntry.Margin=new Thickness(0,0,0,10); parameterBody.Children.Add(editingEntry); parameterBody.Children.Add(fields);
            parameterBody.Children.Add(UI.Section("备注",UI.Field("备注（未验证）",note),false));
            search.TextChanged+=delegate { searchHint.Visibility=search.Text.Length==0 ? Visibility.Visible : Visibility.Collapsed; clearSearch.Visibility=search.Text.Length==0 ? Visibility.Collapsed : Visibility.Visible; if(!rendering && !Host.Frozen) Host.Send("query","surface","lookup","text",search.Text); };
            search.KeyDown+=delegate(object sender,KeyEventArgs e) {
                if(e.Key==Key.Enter) { Host.Send("first","surface","lookup"); e.Handled=true; }
                else if(e.Key==Key.Down && resultButtons.Count>0) { resultButtons[0].Focus(); e.Handled=true; }
            };
        }
        void SetMode(string next) {
            if(next==mode) return;
            positions[mode]=scroll.VerticalOffset; mode=next; back.Content=mode=="edit" ? "‹ 结果" : "‹ 图鉴"; UI.Name(back,Convert.ToString(back.Content));
            searchHeader.Visibility=mode=="search" ? Visibility.Visible : Visibility.Collapsed;
            readingHeader.Visibility=mode=="search" ? Visibility.Collapsed : Visibility.Visible;
            scroll.Content=mode=="search" ? (object)candidates : mode=="edit" ? (object)parameterBody : article;
            UpdateActions(); double position; scroll.ScrollToVerticalOffset(positions.TryGetValue(mode,out position) ? position : 0); UI.Fade(scroll); Host.Manager.FitContent();
        }
        void UpdateActions() {
            bool busy=Data.Flag(state,"calculating");
            feedback.Text=mode=="search" ? Data.Text(state,"search_error","") : Data.Text(state,"parameter_error",busy ? "正在计算…" : "");
            if(mode!="search" && feedback.Text.Length==0 && busy) feedback.Text="正在计算…";
            if(mode!="search" && feedback.Text.Length==0) feedback.Text=Data.Text(state,"operation_receipt","");
            feedback.ToolTip=feedback.Text; System.Windows.Automation.AutomationProperties.SetHelpText(feedback,feedback.Text);
            bool shortReceipt=false;
            if(mode!="search" && feedback.Text==Data.Text(state,"operation_receipt","")) {
                string brief=Data.Text(state,"operation_brief",""); if(brief.Length>0) { feedback.Text=brief; shortReceipt=true; }
            }
            bool receiptInHeader=mode=="result" && shortReceipt;
            headerReceipt.Text=receiptInHeader ? feedback.Text : ""; headerReceipt.ToolTip=feedback.ToolTip; System.Windows.Automation.AutomationProperties.SetHelpText(headerReceipt,Convert.ToString(feedback.ToolTip));
            headerReceipt.Visibility=receiptInHeader ? Visibility.Visible : Visibility.Collapsed;
            bool errorInArticle=mode=="result" && Data.Text(state,"entry_id","").Length>0 && Data.Text(state,"parameter_error","").Length>0 && Data.Text(state,"origin_brief","")=="需要核对 · "+Data.Text(state,"parameter_error","");
            feedback.Visibility=feedback.Text.Length>0 && !receiptInHeader && !errorInArticle ? Visibility.Visible : Visibility.Collapsed;
            bool hasEntry=Data.Text(state,"entry_id","").Length>0;
            resume.Visibility=mode=="search" && hasEntry ? Visibility.Visible : Visibility.Collapsed;
            resume.Content=(Data.Flag(state,"needs_calculation") ? "继续编辑 · " : "继续查看 · ")+Data.Text(state,"entry_name","当前条目")+" ›";
            bool custom=Data.Flag(state,"can_save") && Dirty;
            if(mode=="result") {
                if(bottom.Children.Contains(primary)) bottom.Children.Remove(primary);
                if(!readingHeader.Children.Contains(primary)) { DockPanel.SetDock(primary,Dock.Right); readingHeader.Children.Insert(0,primary); }
                primary.MinHeight=28; primary.Padding=new Thickness(7,3,7,3); primary.Margin=new Thickness(0,0,6,4);
            } else {
                if(readingHeader.Children.Contains(primary)) readingHeader.Children.Remove(primary);
                if(!bottom.Children.Contains(primary)) bottom.Children.Insert(0,primary);
                primary.Margin=new Thickness(0,0,6,6);
            }
            bottom.Visibility=hasEntry && (mode=="edit" && Data.Array(state,"fields").Length>0 || mode=="result" && custom) ? Visibility.Visible : Visibility.Collapsed;
            saveCalculation.Visibility=custom && mode=="result" ? Visibility.Visible : Visibility.Collapsed;
            primary.Visibility=Data.Array(state,"fields").Length>0 ? Visibility.Visible : Visibility.Collapsed;
            primary.Background=mode=="edit" || Data.Flag(state,"needs_calculation") ? UI.Gold : Brushes.Transparent; primary.Foreground=mode=="edit" || Data.Flag(state,"needs_calculation") ? UI.Background : UI.Muted;
            primary.IsEnabled=!busy; primary.Content=busy ? "正在计算…" : mode=="edit" ? "重新计算" : Data.Flag(state,"needs_calculation") ? "补全条件" : "条件"; UI.Name(primary,Convert.ToString(primary.Content));
        }
        void Calculate() { if(Host.Frozen || Data.Flag(state,"calculating") || Data.Text(state,"entry_id","").Length==0) return; FlushEdit(); state["calculating"]=true; state["parameter_error"]=""; state["can_save"]=false; UpdateActions(); Host.Send("calculate","surface","lookup"); }
        void Edited(bool resultChanged=true) {
            if(rendering || Host.Frozen) return; ++draftRevision; changed=Dirty=true;
            if(resultChanged) { state["calculating"]=false; state["parameter_error"]=""; state["needs_calculation"]=true; state["can_save"]=false; articleSignature=""; article.Children.Clear();
                article.Children.Add(UI.Text("条件已修改",17)); article.Children.Add(UI.Text("旧结果已收起。重新计算后查看本次结果。",13,UI.Gold)); }
            UpdateActions(); FlushEdit();
        }
        public Dictionary<string,object> Raw() { var raw=Data.Map("values",fields.Raw(),"note",UI.Note(note.Text),"draft_revision",draftRevision); Host.CaptureSaveDraft(raw); return raw; }
        public void FlushEdit() { if(!changed) return; var raw=Raw(); if(Host.Send("edit","surface","lookup","values",raw["values"],"note",raw["note"],"draft_revision",draftRevision)) changed=false; }
        public void FocusSearch() { SetMode("search"); search.Focus(); search.SelectAll(); }
        void AddResultButton(Button button,int index) {
            button.KeyDown+=delegate(object sender,KeyEventArgs e) { if(e.Key==Key.Down && index+1<resultButtons.Count) { resultButtons[index+1].Focus(); e.Handled=true; } else if(e.Key==Key.Up) { if(index>0) resultButtons[index-1].Focus(); else search.Focus(); e.Handled=true; } };
            resultButtons.Add(button); candidates.Children.Add(button);
        }
        List<object> CreateActions() {
            bool valid=Data.Flag(state,"can_save"), hasEntry=Data.Text(state,"entry_id","").Length>0;
            var items=new List<object>();
            foreach(string[] pair in new[]{new[]{Data.Flag(state,"favorite") ? "取消收藏" : "收藏条目","favorite"},new[]{"固定到本层","pin"},new[]{"","separator"},new[]{"带入最新已知角色条件","use_latest"},new[]{"撤回本次条件带入","undo_import"},new[]{"","separator"},new[]{Data.Flag(state,"has_saved_plan") ? "更新或另存方案…" : "保存方案…","save_plan"},new[]{"重新读取当前方案","reload_plan"},new[]{"我的方案…","choose_plan"},new[]{"","separator"},new[]{"查看固定参考","view_pin"},new[]{"清除固定参考","clear_pin"}}) {
                string action=pair[1]; bool enabled=action=="view_pin" || action=="clear_pin" ? Data.Flag(state,"has_pin") : action=="undo_import" ? Data.Flag(state,"undo") : action=="use_latest" ? Data.Flag(state,"can_latest") : action=="save_plan" || action=="pin" ? valid : action=="favorite" || action=="provenance" ? hasEntry : action=="reload_plan" ? Data.Flag(state,"has_saved_plan") : true;
                if(action=="separator") { items.Add(new Separator()); continue; }
                var item=UI.Item(pair[0],delegate { FlushEdit(); if(action=="choose_plan") Host.Manager.OpenPage("plans"); else Host.Send(action,"surface","lookup"); },enabled);
                if(!enabled) {
                    string reason=action=="undo_import" ? "尚无可撤回的条件带入" : action=="reload_plan" ? "先打开一个已保存方案" : action=="view_pin" || action=="clear_pin" ? "先固定一个条目" : action=="use_latest" ? "当前没有可带入的已知角色条件" : Data.Flag(state,"needs_calculation") ? "先重新计算有效条件" : "当前没有可保存的有效数值条件";
                    item.ToolTip=reason; System.Windows.Controls.ToolTipService.SetShowOnDisabled(item,true); System.Windows.Automation.AutomationProperties.SetHelpText(item,reason);
                }
                items.Add(item);
            }
            items.Add(UI.Item("方案与收藏（完整面板）",delegate { Host.Send("panel","page","workspace"); })); return items;
        }
        void ShowActions() { UI.Menu(more,CreateActions().ToArray());
        }
        static Grid LabeledValues(object[] values) {
            var grid=new Grid { Margin=new Thickness(0,4,0,8) }; grid.ColumnDefinitions.Add(new ColumnDefinition()); grid.ColumnDefinitions.Add(new ColumnDefinition { Width=new GridLength(1.05,GridUnitType.Star) }); int index=0;
            foreach(object raw in values) {
                var value=raw as Dictionary<string,object>; if(value==null) continue; grid.RowDefinitions.Add(new RowDefinition { Height=GridLength.Auto });
                var label=UI.Text(Data.Text(value,"label",""),14,UI.Muted); label.Margin=new Thickness(0,5,10,5); Grid.SetRow(label,index); grid.Children.Add(label);
                string unit=Data.Text(value,"unit",""); var number=UI.Text(Data.Text(value,"value","?")+(unit.Length>0 ? " "+unit : ""),14); number.FontWeight=FontWeights.SemiBold;
                var body=UI.Stack(number); string condition=Data.Text(value,"condition",""); if(condition.Length>0) body.Children.Add(UI.Text(condition,13,UI.Muted));
                body.Margin=new Thickness(0,4,0,6); Grid.SetRow(body,index++); Grid.SetColumn(body,1); grid.Children.Add(body);
            } return grid;
        }
        Expander RememberSection(string identity,string title,UIElement body,bool initial) {
            bool open; if(!openedSections.TryGetValue(identity,out open)) open=initial; var section=UI.Section(title,body,open);
            section.Expanded+=delegate { openedSections[identity]=true; }; section.Collapsed+=delegate { openedSections[identity]=false; }; articleSections[identity]=section; return section;
        }
        Dictionary<string,Control> ArticleTargets(bool existingHeaders) {
            var targets=new Dictionary<string,Control>(articleLinks);
            foreach(var pair in articleSections) { if(!existingHeaders) targets[pair.Key]=pair.Value; else if(pair.Value.Template!=null && VisualTreeHelper.GetChildrenCount(pair.Value)>0) { var title=pair.Value.Template.FindName("title",pair.Value) as Control; if(title!=null) targets[pair.Key]=title; } }
            return targets;
        }
        void RenderArticle(Dictionary<string,object> data) {
            string signature=new JavaScriptSerializer { MaxJsonLength=524288 }.Serialize(Data.Map("entry",Data.Text(data,"entry_id",""),"notice",Data.Text(data,"primary_notice",""),"notice_brief",Data.Text(data,"notice_brief",""),"brief",Data.Text(data,"primary_brief",""),"sections",Data.Array(data,"numeric_sections"),"summary",Data.Array(data,"primary_values"),"note",Data.Text(data,"primary_note",""),"reading_notes",Data.Array(data,"reading_notes"),"recipes",Data.Array(data,"recipes"),"text",Data.Text(data,"result",""),"origin",Data.Text(data,"origin_brief",""),"status",Data.Text(data,"status",""),"favorite",Data.Flag(data,"favorite"),"can_save",Data.Flag(data,"can_save"),"description",Data.Text(data,"description",""),"related",Data.Array(data,"related")));
            if(signature==articleSignature) return;
            var priorFocus=Keyboard.FocusedElement; var previous=ArticleTargets(true); articleSections.Clear(); articleLinks.Clear(); articleSignature=signature; article.Children.Clear();
            string identity=Data.Text(data,"entry_id",""), name=Data.Text(data,"entry_name","");
            if(identity.Length==0) return;
            object[] sections=Data.Array(data,"numeric_sections"), main=Data.Array(data,"primary_values"), readingNotes=Data.Array(data,"reading_notes");
            var secondary=new StackPanel(); var primaryBody=readingNotes.Length>0 ? secondary : article;
            string primaryBrief=Data.Text(data,"primary_brief","");
            bool compactResult=main.Length==2 && (identity.StartsWith("actors.hero.spells.") || primaryBrief.Length>0);
            bool compactHealing=main.Length==2 && primaryBrief.Length>0;
            var title=new DockPanel { Margin=new Thickness(0,0,0,6) };
            var picture=UI.Artwork(Data.Object(data,"artwork"),24); DockPanel.SetDock(picture,Dock.Left); title.Children.Add(picture);
            var nameText=UI.Text(name,14); nameText.FontWeight=FontWeights.SemiBold;
            var headingText=UI.Stack(nameText); headingText.VerticalAlignment=VerticalAlignment.Center;
            string variant=Data.Text(data,"entry_hint",""); if(variant.Length>0 && !(compactResult && variant=="法术")) headingText.Children.Add(UI.Text(variant,12,UI.Muted));
            string imageCaption=Data.Text(Data.Object(data,"artwork"),"caption","");
            title.Children.Add(headingText); article.Children.Add(title);
            var contextNotes=new StackPanel();
            string prerequisite=Data.Text(data,"primary_notice","");
            if(prerequisite.Length>0) {
                string shortNotice=Data.Text(data,"notice_brief",prerequisite);
                var notice=UI.Text(shortNotice,11,UI.Gold); notice.Margin=new Thickness(0,0,0,4); contextNotes.Children.Add(notice);
                if(shortNotice!=prerequisite) secondary.Children.Add(UI.Text(prerequisite,13,UI.Gold));
            }
            if(primaryBrief.Length>0) { bool example=primaryBrief.Contains("示例"); var basis=UI.Text(primaryBrief,11,example ? UI.Gold : UI.Muted); basis.LineHeight=16; if(example) { basis.FontWeight=FontWeights.SemiBold; article.Children.Add(basis); } else contextNotes.Children.Add(basis); }
            string introduction=Data.Text(data,"introduction","");
            string origin=Data.Text(data,"origin_brief","");
            bool conditioned=Data.Array(data,"fields").Length>0;
            bool caution=origin.StartsWith("旧") || origin.StartsWith("条件") || origin.StartsWith("需要") || origin.StartsWith("参考来源") || origin.StartsWith("种植");
            foreach(object raw in readingNotes) { string text=Convert.ToString(raw); if(text.Length==0) continue; var mechanism=UI.Text(text,13); mechanism.Margin=new Thickness(0,0,0,8); article.Children.Add(mechanism); }
            var primaryKeys=new HashSet<string>(); var notes=new HashSet<string>();
            var metrics=new UniformGrid { Columns=main.Length, Margin=new Thickness(0,compactHealing ? 0 : 2,0,compactHealing ? 0 : compactResult ? 4 : 10) };
            foreach(object raw in main) {
                var value=(Dictionary<string,object>)raw; string label=Data.Text(value,"label",""), number=Data.Text(value,"value","?"), unit=Data.Text(value,"unit","");
                primaryKeys.Add(label+"|"+number+"|"+unit);
                if(main.Length==3 || compactResult) {
                    var labelText=UI.Text(label,compactResult ? 12 : 13,UI.Muted);
                    var numberText=UI.Text(number+(unit.Length>0 ? " "+unit : ""),compactResult ? 16 : 17); numberText.FontWeight=FontWeights.SemiBold;
                    if(compactHealing) {
                        var cell=UI.Text("",12,UI.Muted); cell.Inlines.Add(new System.Windows.Documents.Run(label+" "));
                        cell.Inlines.Add(new System.Windows.Documents.Run(number+(unit.Length>0 ? " "+unit : "")) { FontSize=16,FontWeight=FontWeights.SemiBold,Foreground=UI.Ink });
                        UI.Name(cell,label+" "+number+(unit.Length>0 ? " "+unit : ""));
                        metrics.Children.Add(cell);
                    } else if(compactResult) {
                        var cell=UI.Text((label=="普通施法消耗" ? "普通消耗" : label)+" ",12,UI.Muted);
                        cell.Inlines.Add(new System.Windows.Documents.Run(number) { FontSize=16,FontWeight=FontWeights.SemiBold,Foreground=UI.Ink });
                        if(unit.Length>0) cell.Inlines.Add(new System.Windows.Documents.Run(" "+unit));
                        UI.Name(cell,label+" "+number+(unit.Length>0 ? " "+unit : "")); cell.ToolTip=label+" "+number+(unit.Length>0 ? " "+unit : ""); metrics.Children.Add(cell);
                    } else metrics.Children.Add(UI.Stack(labelText,numberText));
                } else {
                var line=new DockPanel { Margin=new Thickness(0,0,0,5) };
                var metric=UI.Text(number+(unit.Length>0 ? " "+unit : ""),16); metric.FontWeight=FontWeights.SemiBold; DockPanel.SetDock(metric,Dock.Right); line.Children.Add(metric);
                var caption=UI.Text(label,13); caption.VerticalAlignment=VerticalAlignment.Center; caption.Margin=new Thickness(0,0,12,0); line.Children.Add(caption); primaryBody.Children.Add(line);
                }
                string noteText=Data.Text(value,"condition",""); if(noteText.Length>0) notes.Add(noteText);
            }
            if(main.Length==3 || compactResult) primaryBody.Children.Add(metrics);
            if(contextNotes.Children.Count>0) article.Children.Add(contextNotes);
            string primaryNote=Data.Text(data,"primary_note",""); if(primaryNote.Length>0) { if(compactResult) secondary.Children.Add(UI.Text(primaryNote,14,UI.Gold)); else if(identity.StartsWith("items.weapon.") || identity.StartsWith("items.armor.")) { secondary.Children.Add(UI.Text(primaryNote,14,UI.Gold)); if(prerequisite.Length==0) article.Children.Add(UI.Text(primaryBrief.Length>0 ? "修正未计入" : "基础参考 · 未计其他加成",12,UI.Muted)); } else notes.Add(primaryNote); }
            foreach(string noteText in notes) { var noteLine=UI.Text(noteText,14,UI.Gold); noteLine.Margin=new Thickness(0,2,0,8); (compactResult ? secondary : article).Children.Add(noteLine); }
            if(caution || conditioned) { var context=UI.Text(origin,13,caution ? UI.Gold : UI.Muted); context.Margin=new Thickness(0,0,0,8); (compactResult && !caution ? secondary : article).Children.Add(context); }
            if(introduction.Length>0 && !Array.Exists(readingNotes,delegate(object value) { return Convert.ToString(value)==introduction; })) { var purpose=UI.Text(introduction,14,UI.Muted); purpose.Margin=new Thickness(0,0,0,8); (readingNotes.Length>0 || main.Length>0 ? secondary : article).Children.Add(purpose); }
            if(imageCaption.Length>0 && imageCaption!="游戏原始图像") { var caption=UI.Text(imageCaption,13,UI.Muted); caption.Margin=new Thickness(0,0,0,8); (compactResult ? secondary : article).Children.Add(caption); }
            var recipeBody=compactResult ? secondary : article;
            foreach(object raw in Data.Array(data,"recipes")) {
                var recipe=raw as Dictionary<string,object>; if(recipe==null) continue;
                string recipeId=Data.Text(recipe,"id",""), recipeToken=Data.Text(recipe,"token",""), recipeName=Data.Text(recipe,"name",name);
                var add=UI.Button("加入炼金目标",delegate { if(!Host.Frozen) { FlushEdit(); Host.Send("alchemy_recipe","surface","lookup","recipe",recipeId,"token",recipeToken); } },true);
                if(Data.Array(data,"recipes").Length>1 || recipeName!=name) { var recipeHeading=UI.Text(recipeName,14); recipeHeading.Margin=new Thickness(0,6,0,2); recipeBody.Children.Add(recipeHeading); }
                add.HorizontalAlignment=HorizontalAlignment.Left; add.ToolTip="将"+recipeName+"加入现有炼金计划"; UI.Name(add,"加入炼金目标 · "+recipeName); recipeBody.Children.Add(add); articleLinks[identity+"/recipe/"+recipeId]=add;
            }
            string description=Data.Text(data,"description","");
            if(description.Length>0 && description!=introduction) {
                string remainder=description.StartsWith(introduction) ? description.Substring(introduction.Length).Trim() : description;
                var explanation=UI.Text(remainder,14); explanation.Margin=new Thickness(0,0,0,12); secondary.Children.Add(explanation);
            }
            if(sections.Length==0) { var text=new StackPanel(); UI.Article(text,Data.Text(data,"result","")); secondary.Children.Add(text); }
            foreach(object raw in sections) {
                var section=raw as Dictionary<string,object>; if(section==null) continue;
                string sectionTitle=Data.Text(section,"title","数值"); object[] columns=Data.Array(section,"columns"), rows=Data.Array(section,"rows");
                var values=new List<object>();
                foreach(string field in new[]{"values","selected_values"}) foreach(object item in Data.Array(section,field)) {
                    var value=(Dictionary<string,object>)item;
                    if(!primaryKeys.Contains(Data.Text(value,"label","")+"|"+Data.Text(value,"value","")+"|"+Data.Text(value,"unit",""))) values.Add(item);
                }
                if(values.Count>0) { var subtitle=UI.Text(sectionTitle,14); subtitle.FontWeight=FontWeights.SemiBold; subtitle.Margin=new Thickness(0,8,0,4); secondary.Children.Add(subtitle); secondary.Children.Add(LabeledValues(values.ToArray())); }
                if(columns.Length>0 && rows.Length>0) {
                    var table=new StackPanel(); int rowIndex=0;
                    foreach(object rawRow in rows) {
                        var cells=rawRow as object[];
                        if(cells==null && rawRow is System.Collections.ArrayList) cells=((System.Collections.ArrayList)rawRow).ToArray();
                        if(cells==null) continue; var labeled=new List<object>();
                        for(int i=1;i<Math.Min(columns.Length,cells.Length);i++) labeled.Add(Data.Map("label",Convert.ToString(columns[i]),"value",Convert.ToString(cells[i])));
                        string rowTitle=Convert.ToString(columns[0])+" "+(cells.Length>0 ? Convert.ToString(cells[0]) : "");
                        bool current=section.ContainsKey("selected_row") && section["selected_row"]!=null && Data.Number(section,"selected_row")==rowIndex++;
                        if(current) rowTitle+=" · 当前条件";
                        var rowHeading=UI.Text(rowTitle,14,current ? UI.Gold : UI.Ink); rowHeading.FontWeight=FontWeights.SemiBold; rowHeading.Margin=new Thickness(0,12,0,0); table.Children.Add(rowHeading); table.Children.Add(LabeledValues(labeled.ToArray()));
                    }
                    secondary.Children.Add(UI.Text(sectionTitle,14,UI.Gold)); secondary.Children.Add(table);
                }
                string noteText=Data.Text(section,"note",""); if(noteText.Length>0 && !notes.Contains(noteText)) { var explanation=UI.Text(noteText,13,UI.Muted); explanation.Margin=new Thickness(0,4,0,10); secondary.Children.Add(explanation); }
            }
            var provenance=new StackPanel();
            if(!caution && !conditioned) provenance.Children.Add(UI.Text("官方资料 · "+Data.Text(data,"reference_version",""),13,UI.Muted));
            string prose=Data.Text(data,"result_prose",""); UI.Article(provenance,prose+"\n\n"+Data.Text(data,"status",""));
            int sourceIndex=0; string token=Data.Text(data,"sources_token","");
            foreach(object raw in Data.Array(data,"sources")) { var link=(Dictionary<string,object>)raw; int index=sourceIndex++; var sourceButton=UI.Button(Data.Text(link,"label","官方源码"),delegate { Host.Send("source_link","surface","lookup","index",index,"token",token); }); provenance.Children.Add(sourceButton); articleLinks[identity+"/source/"+Data.Text(link,"url",Convert.ToString(index))]=sourceButton; }
            if(secondary.Children.Count>0) article.Children.Add(RememberSection(identity+"/details","详情",secondary,main.Length==0 && description.Length==0));
            int relatedIndex=0;
            foreach(object raw in Data.Array(data,"related")) {
                var row=(Dictionary<string,object>)raw; int index=relatedIndex++; string relatedToken=Data.Text(row,"token","");
                var link=UI.Button(Data.Text(row,"text","")+" ›",delegate { FlushEdit(); Host.Send("related","surface","lookup","index",index,"token",relatedToken); });
                link.HorizontalAlignment=HorizontalAlignment.Left; article.Children.Add(link); articleLinks[identity+"/related/"+index]=link;
            }
            article.Children.Add(RememberSection(identity+"/provenance","条件与来源",provenance,false));
            Host.Manager.RebindTaskFocus("lookup",previous,ArticleTargets(false),mode=="search" ? (UIElement)search : back,priorFocus);
        }
        public void Render(Dictionary<string,object> d) {
            if(Data.Number(d,"draft_revision")<draftRevision) return;
            rendering=true; try {
                state=d; editingEntry.Text=Data.Text(d,"entry_name","")+(Data.Text(d,"entry_hint","").Length>0 ? " · "+Data.Text(d,"entry_hint","") : "")+" · 条件";
                string choices=String.Join("|",Array.ConvertAll(Data.Array(d,"categories"),delegate(object value) { return Convert.ToString(value); }));
                if(!Object.Equals(category.Tag,choices)) { category.Items.Clear(); foreach(object value in Data.Array(d,"categories")) category.Items.Add(Convert.ToString(value)); category.Tag=choices; }
                category.SelectedItem=Data.Text(d,"category","常用");
                long total=Data.Number(d,"total_count"), shown=Data.Number(d,"shown_count"), offset=Data.Number(d,"page_offset");
                listing.Text=Data.Flag(d,"suggested") ? "" : total>shown ? (shown>0 ? (offset+1)+"–"+(offset+shown)+" / "+total : "0 / "+total) : total+" 项";
                scopeSource.Text=Data.Text(d,"scope_source",""); scopeSource.Visibility=scopeSource.Text.Length>0 ? Visibility.Visible : Visibility.Collapsed;
                moreResults.Content=Data.Flag(d,"suggested") ? "浏览全部资料" : "下一页";
                UI.Name(moreResults,Convert.ToString(moreResults.Content));
                moreResults.Visibility=Data.Flag(d,"can_more") ? Visibility.Visible : Visibility.Collapsed;
                previousResults.Visibility=Data.Flag(d,"can_previous") ? Visibility.Visible : Visibility.Collapsed;
                draftRevision=Data.Number(d,"draft_revision"); Dirty=Data.Flag(d,"dirty"); pinned.Visibility=Data.Flag(d,"has_pin") ? Visibility.Visible : Visibility.Collapsed;
                if(!search.IsKeyboardFocused) UI.Replace(search,Data.Text(d,"query",""));
                var rows=Data.Array(d,"rows"); var suggestions=Data.Array(d,"suggestions"); var serializer=new JavaScriptSerializer { MaxJsonLength=524288 }; string signature=serializer.Serialize(rows)+serializer.Serialize(suggestions)+Data.Flag(d,"can_more")+Data.Flag(d,"can_previous")+offset;
                if(signature!=rowsSignature) {
                    int focused=resultButtons.FindIndex(delegate(Button b) { return b.IsKeyboardFocusWithin; }); candidates.Children.Clear(); resultButtons.Clear(); string group="";
                    foreach(object item in rows) {
                        var row=(Dictionary<string,object>)item; int index=resultButtons.Count; string token=Data.Text(row,"token","");
                        var button=UI.Button("",delegate { if(!Host.Frozen) Host.Send("select","surface","lookup","index",index,"token",token); });
                        string text=Data.Text(row,"text",""); string nextGroup=Data.Text(row,"group","");
                        if(nextGroup.Length>0 && nextGroup!=group) { var label=UI.Text(nextGroup,12,UI.Muted); label.Margin=new Thickness(2,10,0,4); candidates.Children.Add(label); group=nextGroup; }
                        button.Content=UI.ReferenceRow(Data.Text(row,"name",text),Data.Text(row,"hint","").Length>0 ? Data.Text(row,"hint","") : Data.Text(row,"kind",""),Data.Object(row,"artwork"));
                        UI.Name(button,text); button.ToolTip=Data.Text(row,"context",""); button.HorizontalContentAlignment=HorizontalAlignment.Stretch;
                        button.Background=Brushes.Transparent; button.BorderBrush=UI.Line; button.BorderThickness=new Thickness(0); button.Padding=new Thickness(2,4,4,4); button.Margin=new Thickness(0);
                        AddResultButton(button,index);
                    }
                    if(rows.Length==0 && suggestions.Length>0) {
                        var prompt=UI.Text("是否要找",13,UI.Muted); prompt.Margin=new Thickness(0,0,0,6); candidates.Children.Add(prompt);
                        foreach(object item in suggestions) {
                            var row=(Dictionary<string,object>)item; int index=resultButtons.Count; string token=Data.Text(row,"token","");
                            var button=UI.Button("",delegate { if(!Host.Frozen) Host.Send("suggestion","surface","lookup","index",index,"token",token); });
                            string text=Data.Text(row,"text",""); button.Content=UI.ImageRow(text,Data.Object(row,"artwork")); UI.Name(button,"近似建议 · "+text); button.HorizontalContentAlignment=HorizontalAlignment.Stretch;
                            AddResultButton(button,index);
                        }
                    } else if(rows.Length==0) candidates.Children.Add(UI.Text("没有匹配条目，可清空搜索或切换分类。",13,UI.Muted));
                    if(Data.Flag(d,"can_more") || Data.Flag(d,"can_previous")) candidates.Children.Add(resultPages);
                    if(focused>=0 && focused<resultButtons.Count && mode=="search") resultButtons[focused].Focus(); rowsSignature=signature;
                }
                object[] specs=Data.Array(d,"fields"); var rawValues=new Dictionary<string,object>();
                foreach(object item in specs) { var spec=(Dictionary<string,object>)item; rawValues[Data.Text(spec,"key","")]=Data.Text(spec,"raw",""); }
                fields.Render(specs,rawValues,true); UI.Replace(note,Data.Text(d,"note","")); RenderArticle(d);
                string nextEntry=Data.Text(d,"entry_id","");
                if(nextEntry!=entry) { positions.Remove("result"); positions.Remove("edit"); entry=nextEntry; }
                if(Data.Flag(d,"focus_edit")) { SetMode("edit"); scroll.ScrollToTop(); }
                else if(Data.Flag(d,"focus_result")) { SetMode("result"); scroll.ScrollToTop(); Dispatcher.BeginInvoke(new Action(delegate { if(primary.IsVisible) primary.Focus(); else back.Focus(); })); }
                else if((Data.Flag(d,"focus_listing") || Data.Flag(d,"focus_suggestions")) && mode=="search" && resultButtons.Count>0) { if(Data.Flag(d,"focus_listing")) scroll.ScrollToTop(); resultButtons[0].Focus(); }
                else if(nextEntry.Length==0 && mode!="search") SetMode("search");
                UpdateActions(); Host.Manager.FitContent();
            } finally { rendering=false; }
        }
    }

    sealed class SettingsForm : Grid {
        readonly Helper Host;
        readonly StackPanel body=new StackPanel();
        readonly Dictionary<string,Control> values=new Dictionary<string,Control>();
        readonly Dictionary<string,TextBox> bindings=new Dictionary<string,TextBox>();
        readonly TextBlock status=UI.Text("",12,UI.Muted), feedback=UI.Text("",12,UI.Gold);
        readonly WrapPanel persistence;
        bool rendering,changed,initialized;
        long draftRevision;
        public bool Dirty;
        public FrameworkElement Connection;
        public UIElement Editable { get { return this; } }
        Expander connectionSection;
        public void Prepend(FrameworkElement connection) { connectionSection=UI.Section("连接与启动 · 更改后立即应用",connection,false); body.Children.Insert(0,connectionSection); }
        public void OpenConnection() { if(connectionSection!=null) { connectionSection.IsExpanded=true; connectionSection.BringIntoView(); } }
        public SettingsForm(Helper host) {
            Host=host; RowDefinitions.Add(new RowDefinition()); RowDefinitions.Add(new RowDefinition { Height=GridLength.Auto }); var scroll=UI.Scroll(body); Children.Add(scroll);
            var follow=UI.Name(new CheckBox { Content="跟随游戏窗口" },"跟随游戏窗口"); values["enabled"]=follow; body.Children.Add(follow); follow.Checked+=delegate { Edited(); }; follow.Unchecked+=delegate { Edited(); };
            var shortcuts=new StackPanel(); shortcuts.Children.Add(UI.Text("可以修改或清空禁用；快捷键需含 Ctrl 或 Alt。",11,UI.Muted)); foreach(string[] pair in new[]{new[]{"capture","立即备份已保存进度"},new[]{"show","显示随行助手"},new[]{"library","图鉴"},new[]{"backups","存档历史"},new[]{"play_toggle","开关游戏跟随"},new[]{"quick","收起或展开随行助手"}}) { var edit=UI.Edit(pair[1]+"快捷键",80); bindings[pair[0]]=edit; edit.TextChanged+=delegate { Edited(); }; shortcuts.Children.Add(UI.Field(pair[1],edit)); } body.Children.Add(UI.Section("全局快捷键",shortcuts,false)); body.Children.Add(UI.Section("快捷键注册状态",status,false));
            persistence=UI.Buttons(UI.Button("保存跟随与快捷键",delegate { FlushEdit(); Host.Send("settings_save","surface","settings"); },true),UI.Button("更多",delegate { var button=(Button)persistence.Children[1]; UI.Menu(button,UI.Item("重新读取跟随与快捷键",delegate { FlushEdit(); Host.Send("settings_reload","surface","settings"); }),UI.Item("完整设置面板",delegate { Host.Send("panel","page","play-settings"); })); })); persistence.Margin=new Thickness(0,10,0,0); var bottom=UI.Stack(feedback,persistence); Grid.SetRow(bottom,1); Children.Add(bottom);
        }
        void Edited() { if(rendering || !initialized || Host.Frozen) return; ++draftRevision; changed=Dirty=true; feedback.Text="已修改，尚未保存"; FlushEdit(); }
        public Dictionary<string,object> Raw() { var v=new Dictionary<string,object>(); var b=new Dictionary<string,object>(); foreach(var pair in values) { var check=pair.Value as CheckBox; var combo=pair.Value as ComboBox; var text=pair.Value as TextBox; v[pair.Key]=check!=null ? (object)(check.IsChecked==true) : combo!=null ? Convert.ToString(combo.SelectedItem) : text.Text; } foreach(var pair in bindings) b[pair.Key]=pair.Value.Text; return Data.Map("values",v,"bindings",b,"draft_revision",draftRevision); }
        public void FlushEdit() { if(!initialized || !changed) return; var raw=Raw(); if(Host.Send("settings_edit","surface","settings","values",raw["values"],"bindings",raw["bindings"],"draft_revision",draftRevision)) changed=false; }
        public void Render(Dictionary<string,object> d) { persistence.IsEnabled=!Data.Flag(d,"io_busy"); if(Data.Number(d,"draft_revision")<draftRevision) return; rendering=true; try { draftRevision=Data.Number(d,"draft_revision"); var v=Data.Object(d,"values"); var b=Data.Object(d,"bindings"); foreach(var pair in values) { var check=pair.Value as CheckBox; var combo=pair.Value as ComboBox; var text=pair.Value as TextBox; if(check!=null) check.IsChecked=Data.Flag(v,pair.Key); else if(combo!=null) { string value=Data.Text(v,pair.Key,""); if(!combo.Items.Contains(value)) combo.Items.Add(value); combo.SelectedItem=value; } else UI.Replace(text,Data.Text(v,pair.Key,"")); } foreach(var pair in bindings) UI.Replace(pair.Value,Data.Text(b,pair.Key,"")); feedback.Text=Data.Text(d,"status",""); status.Text=Data.Text(d,"registration",""); Dirty=Data.Flag(d,"dirty"); initialized=true; } finally { rendering=false; } }
    }

    sealed class PlansForm : Grid {
        readonly Helper Host; readonly TextBox search=UI.Edit("按方案名称或备注搜索",200);
        readonly ComboBox kind=UI.Combo("方案类型","全部类型","数值方案","装备方案","炼金方案","手动草稿","角色条件"), order=UI.Combo("方案排序","最近更新","名称");
        readonly StackPanel rows=new StackPanel(); bool rendering;
        public PlansForm(Helper host) {
            Host=host;
            var choices=new Grid(); choices.ColumnDefinitions.Add(new ColumnDefinition()); choices.ColumnDefinitions.Add(new ColumnDefinition());
            var typeField=UI.Field("类型",kind); typeField.Margin=new Thickness(0,0,8,14); choices.Children.Add(typeField);
            var orderField=UI.Field("排序",order); Grid.SetColumn(orderField,1); choices.Children.Add(orderField);
            var filters=UI.Stack(UI.Field("搜索方案",search),choices);
            Children.Add(UI.Scroll(UI.Stack(UI.Section("筛选我的方案",filters,false),rows)));
            search.TextChanged+=delegate { Filter(); }; kind.SelectionChanged+=delegate { Filter(); }; order.SelectionChanged+=delegate { Filter(); };
        }
        void Filter() { if(!rendering && !Host.Frozen) Host.Send("filter_plans","surface","lookup","query",search.Text,"kind",Convert.ToString(kind.SelectedItem),"order",Convert.ToString(order.SelectedItem)); }
        public void Render(Dictionary<string,object> d) { rendering=true; try { rows.Children.Clear(); foreach(object item in Data.Array(d,"rows")) { var row=(Dictionary<string,object>)item; string id=Data.Text(row,"id",""); var button=UI.Button("",delegate { if(!Host.Frozen) Host.Send("open_plan","surface","lookup","id",id); }); string text=Data.Text(row,"text",""); button.Content=UI.ImageRow(text,Data.Object(row,"artwork")); UI.Name(button,text); button.HorizontalContentAlignment=HorizontalAlignment.Stretch; rows.Children.Add(button); } if(rows.Children.Count==0) rows.Children.Add(UI.Text("没有匹配的方案。可以修改筛选，或先保存一个方案。",13,UI.Muted)); } finally { rendering=false; } }
    }
}
