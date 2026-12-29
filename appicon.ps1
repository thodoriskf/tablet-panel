# Saves a 256px PNG of a program's or Start-menu app's icon (what Explorer shows), for the panel's Launch buttons.
# Usage: appicon.ps1 -Target "C:\path\app.exe" | "shell:AppsFolder\<AUMID>"  -Out icon.png
param([Parameter(Mandatory)][string]$Target, [Parameter(Mandatory)][string]$Out, [int]$Size = 256)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class ShellIcon {
    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public ushort bmPlanes, bmBitsPixel; public IntPtr bmBits; }
    [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int size, out BITMAP bm);
    public static void Save(string target, string outPath, int size) {
        IShellItemImageFactory f;
        SHCreateItemFromParsingName(target, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
        IntPtr hbm;
        int hr = f.GetImage(new SIZE { cx = size, cy = size }, 0x1 /* SIIGBF_BIGGERSIZEOK */ | 0x4 /* ICONONLY */, out hbm);
        if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        try {
            // the HBITMAP is a bottom-up DIB section of premultiplied BGRA: read its bits directly so the alpha survives
            // (Image.FromHbitmap drops alpha, and LockBits on its result crashed)
            BITMAP bm; GetObject(hbm, Marshal.SizeOf(typeof(BITMAP)), out bm);
            if (bm.bmBits == IntPtr.Zero || bm.bmBitsPixel != 32) throw new Exception("not a 32-bit DIB");
            int w = bm.bmWidth, h = bm.bmHeight, stride = bm.bmWidthBytes;
            var buf = new byte[stride * h];
            Marshal.Copy(bm.bmBits, buf, 0, buf.Length);
            using (var dst = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
                var dd = dst.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                var row = new byte[w * 4];
                for (int y = 0; y < h; y++) {
                    Buffer.BlockCopy(buf, (h - 1 - y) * stride, row, 0, w * 4);     // flip: DIB rows run bottom-up
                    for (int i = 0; i < row.Length; i += 4) {                          // un-premultiply
                        int a = row[i + 3];
                        if (a > 0 && a < 255) for (int c = 0; c < 3; c++) row[i + c] = (byte)Math.Min(255, row[i + c] * 255 / a);
                    }
                    Marshal.Copy(row, 0, dd.Scan0 + y * dd.Stride, row.Length);
                }
                dst.UnlockBits(dd);
                dst.Save(outPath, ImageFormat.Png);
            }
        } finally { DeleteObject(hbm); }
    }
}
'@
[ShellIcon]::Save($Target, $Out, $Size)
