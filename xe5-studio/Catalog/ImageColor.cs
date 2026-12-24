#nullable disable
using System.Runtime.InteropServices;

namespace XE5Studio.Catalog;

/// Average colour of an image file via Windows Imaging Component (built into Windows; no packages):
/// decode the first frame, convert to 32bpp BGRA, scale to 1×1 with Fant interpolation (an area average).
public static class ImageColor
{
    static readonly Guid ClsidWicFactory = new("cacaf262-9370-4615-a13b-9f5539da4c0a");
    static readonly Guid PixelFormat32bppBGRA = new("6fddc324-4e03-4bfe-b185-3d77768dc90f");
    const uint GenericRead = 0x80000000;
    const int WICDecodeMetadataCacheOnDemand = 0;
    const int WICBitmapInterpolationModeFant = 3;
    const int WICBitmapDitherTypeNone = 0;
    const int WICBitmapPaletteTypeCustom = 0;

    [ComImport, Guid("00000120-a8f2-4877-ba0a-fd2b6645fb94"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWICBitmapSource
    {
        void GetSize(out uint w, out uint h);
        void GetPixelFormat(out Guid fmt);
        void GetResolution(out double x, out double y);
        void CopyPalette(IntPtr palette);
        void CopyPixels(IntPtr rect, uint stride, uint size, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] byte[] buffer);
    }

    [ComImport, Guid("3B16811B-6A43-4ec9-A813-3D930C13B940"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWICBitmapFrameDecode
    {
        void GetSize(out uint w, out uint h);
        void GetPixelFormat(out Guid fmt);
        void GetResolution(out double x, out double y);
        void CopyPalette(IntPtr palette);
        void CopyPixels(IntPtr rect, uint stride, uint size, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] byte[] buffer);
    }

    [ComImport, Guid("9EDDE9E7-8DEE-47ea-99DF-E6FAF2ED44BF"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWICBitmapDecoder
    {
        void QueryCapability(IntPtr stream, out uint caps);
        void Initialize(IntPtr stream, int options);
        void GetContainerFormat(out Guid fmt);
        void GetDecoderInfo(out IntPtr info);
        void CopyPalette(IntPtr palette);
        void GetMetadataQueryReader(out IntPtr reader);
        void GetPreview(out IntPtr source);
        void GetColorContexts(uint count, IntPtr contexts, out uint actual);
        void GetThumbnail(out IntPtr thumb);
        void GetFrameCount(out uint count);
        void GetFrame(uint index, out IWICBitmapFrameDecode frame);
    }

    [ComImport, Guid("00000301-a8f2-4877-ba0a-fd2b6645fb94"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWICFormatConverter
    {
        void GetSize(out uint w, out uint h);
        void GetPixelFormat(out Guid fmt);
        void GetResolution(out double x, out double y);
        void CopyPalette(IntPtr palette);
        void CopyPixels(IntPtr rect, uint stride, uint size, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] byte[] buffer);
        void Initialize(IWICBitmapSource source, ref Guid dstFormat, int dither, IntPtr palette, double alphaThreshold, int paletteType);
        void CanConvert(ref Guid src, ref Guid dst, out int can);
    }

    [ComImport, Guid("00000302-a8f2-4877-ba0a-fd2b6645fb94"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWICBitmapScaler
    {
        void GetSize(out uint w, out uint h);
        void GetPixelFormat(out Guid fmt);
        void GetResolution(out double x, out double y);
        void CopyPalette(IntPtr palette);
        void CopyPixels(IntPtr rect, uint stride, uint size, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] byte[] buffer);
        void Initialize(IWICBitmapSource source, uint w, uint h, int mode);
    }

    [ComImport, Guid("ec5ec8a9-c395-4314-9c77-54d7a935ff70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IWICImagingFactory
    {
        void CreateDecoderFromFilename([MarshalAs(UnmanagedType.LPWStr)] string file, IntPtr vendor, uint access, int options, out IWICBitmapDecoder decoder);
        void CreateDecoderFromStream(IntPtr stream, IntPtr vendor, int options, out IntPtr decoder);
        void CreateDecoderFromFileHandle(IntPtr file, IntPtr vendor, int options, out IntPtr decoder);
        void CreateComponentInfo(ref Guid clsid, out IntPtr info);
        void CreateDecoder(ref Guid fmt, IntPtr vendor, out IntPtr decoder);
        void CreateEncoder(ref Guid fmt, IntPtr vendor, out IntPtr encoder);
        void CreatePalette(out IntPtr palette);
        void CreateFormatConverter(out IWICFormatConverter converter);
        void CreateBitmapScaler(out IWICBitmapScaler scaler);
    }

    /// "#rrggbb" or null if the file can't be decoded.
    public static string Average(string path)
    {
        object factoryObj = null; IWICBitmapDecoder dec = null; IWICBitmapFrameDecode frame = null; IWICFormatConverter conv = null; IWICBitmapScaler scaler = null;
        try
        {
            factoryObj = Activator.CreateInstance(Type.GetTypeFromCLSID(ClsidWicFactory, true));
            var factory = (IWICImagingFactory)factoryObj;
            factory.CreateDecoderFromFilename(path, IntPtr.Zero, GenericRead, WICDecodeMetadataCacheOnDemand, out dec);
            dec.GetFrame(0, out frame);
            factory.CreateFormatConverter(out conv);
            var fmt = PixelFormat32bppBGRA;
            conv.Initialize((IWICBitmapSource)frame, ref fmt, WICBitmapDitherTypeNone, IntPtr.Zero, 0, WICBitmapPaletteTypeCustom);
            factory.CreateBitmapScaler(out scaler);
            scaler.Initialize((IWICBitmapSource)conv, 1, 1, WICBitmapInterpolationModeFant);
            var px = new byte[4];
            scaler.CopyPixels(IntPtr.Zero, 4, 4, px);
            return $"#{px[2]:x2}{px[1]:x2}{px[0]:x2}";
        }
        catch { return null; }
        finally
        {
            foreach (var o in new object[] { scaler, conv, frame, dec, factoryObj })
                if (o != null) try { Marshal.ReleaseComObject(o); } catch { }
        }
    }
}
