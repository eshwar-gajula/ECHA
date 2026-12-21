using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

public static class EchaReleaseFiles
{
    private static readonly StringComparer Names = StringComparer.OrdinalIgnoreCase;

    [StructLayout(LayoutKind.Sequential)]
    private struct FileInformation
    {
        public uint Attributes, CreationLow, CreationHigh, AccessLow, AccessHigh, WriteLow, WriteHigh;
        public uint VolumeSerial, SizeHigh, SizeLow, LinkCount, IndexHigh, IndexLow;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security,
        uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInformation information);

    private static FileInformation ManifestInformation(SafeFileHandle handle)
    {
        FileInformation info;
        if (handle.IsInvalid || !GetFileInformationByHandle(handle, out info) ||
            (info.Attributes & ((uint)FileAttributes.ReparsePoint | (uint)FileAttributes.Directory)) != 0)
            throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
        return info;
    }

    private static SafeFileHandle OpenManifest(string path)
    {
        // OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, and read-only sharing.
        // The final path component is inspected without following a reparse point.
        SafeFileHandle handle = CreateFile(path, 0x80000000, 1, IntPtr.Zero, 3, 0x00200000, IntPtr.Zero);
        if (handle.IsInvalid) { handle.Dispose(); throw new InvalidDataException("RELEASE_MANIFEST_INVALID"); }
        return handle;
    }

    private static bool SameManifest(FileInformation a, FileInformation b)
    {
        return a.VolumeSerial == b.VolumeSerial && a.IndexHigh == b.IndexHigh && a.IndexLow == b.IndexLow &&
            a.SizeHigh == b.SizeHigh && a.SizeLow == b.SizeLow && a.WriteHigh == b.WriteHigh && a.WriteLow == b.WriteLow;
    }

    public static byte[] ReadManifest(string path)
    {
        const long maxBytes = 20000000;
        using (SafeFileHandle handle = OpenManifest(path))
        {
            FileInformation before = ManifestInformation(handle);
            ulong length = ((ulong)before.SizeHigh << 32) | before.SizeLow;
            if (length == 0 || length > maxBytes) throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
            using (var stream = new FileStream(handle, FileAccess.Read))
            {
                var bytes = new byte[(int)length];
                int offset = 0;
                while (offset < bytes.Length)
                {
                    int count = stream.Read(bytes, offset, Math.Min(65536, bytes.Length - offset));
                    if (count == 0) throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
                    offset += count;
                }
                if (stream.ReadByte() != -1 || !SameManifest(before, ManifestInformation(handle)))
                    throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
                using (SafeFileHandle named = OpenManifest(path))
                    if (!SameManifest(before, ManifestInformation(named))) throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
                return bytes;
            }
        }
    }

    public static string Hash(string path)
    {
        return HashWithSize(path, null);
    }

    private static string HashWithSize(string path, long? expectedSize)
    {
        // Bind the digest to a non-reparse file handle and verify that the
        // named file still identifies the same object after reading it.
        using (SafeFileHandle handle = OpenManifest(path))
        {
            FileInformation before = ManifestInformation(handle);
            ulong size = ((ulong)before.SizeHigh << 32) | before.SizeLow;
            if (expectedSize.HasValue && (expectedSize.Value < 0 || size != (ulong)expectedSize.Value))
                throw new InvalidDataException("RELEASE_FILE_HASH_MISMATCH");
            using (var stream = new FileStream(handle, FileAccess.Read))
            using (var sha = SHA256.Create())
            {
                string digest = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
                if (!SameManifest(before, ManifestInformation(handle))) throw new InvalidDataException("RELEASE_FILE_CHANGED");
                using (SafeFileHandle named = OpenManifest(path))
                    if (!SameManifest(before, ManifestInformation(named))) throw new InvalidDataException("RELEASE_FILE_CHANGED");
                return digest;
            }
        }
    }

    public static void VerifyWindowsX64Pe(string path, bool expectDll)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("RELEASE_PE_INVALID");
        using (var stream = File.OpenRead(path))
        using (var reader = new BinaryReader(stream))
        {
            if (stream.Length < 128 || reader.ReadUInt16() != 0x5a4d) throw new InvalidDataException("RELEASE_PE_INVALID");
            stream.Position = 0x3c;
            uint offset = reader.ReadUInt32();
            if (offset < 64 || offset > 1024 * 1024 || (long)offset + 26 > stream.Length)
                throw new InvalidDataException("RELEASE_PE_INVALID");
            stream.Position = offset;
            if (reader.ReadUInt32() != 0x00004550 || reader.ReadUInt16() != 0x8664)
                throw new InvalidDataException("RELEASE_PE_INVALID");
            stream.Position = offset + 20;
            ushort optionalSize = reader.ReadUInt16();
            ushort flags = reader.ReadUInt16();
            if (optionalSize < 112 || (long)offset + 24 + optionalSize > stream.Length ||
                (flags & 0x0002) == 0 || ((flags & 0x2000) != 0) != expectDll || reader.ReadUInt16() != 0x20b)
                throw new InvalidDataException("RELEASE_PE_INVALID");
        }
    }

    public static void Verify(string directory, string[] paths, string[] hashes, long[] sizes, int format)
    {
        if (format < 1 || format > 5) throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
        if (paths.Length == 0 || paths.Length > 100000 || hashes.Length != paths.Length || sizes.Length != paths.Length)
            throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
        string root = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var actual = new Dictionary<string, string>(Names);
        var pending = new Stack<string>();
        pending.Push(root);
        while (pending.Count != 0)
        {
            foreach (string entry in Directory.EnumerateFileSystemEntries(pending.Pop()))
            {
                FileAttributes attributes = File.GetAttributes(entry);
                if ((attributes & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException("RELEASE_REPARSE_POINT_REJECTED");
                if ((attributes & FileAttributes.Directory) != 0) pending.Push(entry);
                else
                {
                    string name = entry.Substring(root.Length).Replace('\\', '/');
                    if (!Names.Equals(name, "release-manifest.json")) actual.Add(name, entry);
                }
            }
        }
        var seen = new HashSet<string>(Names);
        var filesToVerify = new string[paths.Length];
        for (int i = 0; i < paths.Length; i++)
        {
            string name = paths[i];
            if (String.IsNullOrEmpty(name) || !Regex.IsMatch(name, @"^[A-Za-z0-9_@.() +,=/-]+$") ||
                !Regex.IsMatch(hashes[i] ?? "", "^[a-f0-9]{64}$") || sizes[i] < 0 || !seen.Add(name))
                throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
            foreach (string part in name.Split('/'))
                if (part.Length == 0 || part == "." || part == ".." || part.EndsWith(".") || part.EndsWith(" "))
                    throw new InvalidDataException("RELEASE_MANIFEST_INVALID");
            string path;
            if (!actual.TryGetValue(name, out path)) throw new InvalidDataException("RELEASE_FILE_MISSING");
            filesToVerify[i] = path;
        }
        if (actual.Count != seen.Count) throw new InvalidDataException("RELEASE_UNLISTED_FILE");
        if (format >= 2 && (!seen.Contains("echa-desktop.exe") || !seen.Contains("sbom/desktop-shell.cdx.json")))
            throw new InvalidDataException("RELEASE_REQUIRED_FILE_MISSING");
        if (format >= 3 && (!seen.Contains("native/terminal-pty/bin/echa-terminal-pty.exe") || !seen.Contains("sbom/terminal-pty.cdx.json") ||
            !seen.Contains("dist/database-recovery.js") || !seen.Contains("dist/schema-version.js")))
            throw new InvalidDataException("RELEASE_REQUIRED_FILE_MISSING");
        if (format >= 4 && (!seen.Contains("dist/cli.js") || !seen.Contains("dist/cli-client.js")))
            throw new InvalidDataException("RELEASE_REQUIRED_FILE_MISSING");
        foreach (string required in new [] { "runtime/node.exe", "dist/main.js", "web/dist/index.html",
            "native/workspace-fs/target/release/echa_workspace_fs.node",
            "native/windows-uia/target/release/echa-windows-uia.exe", "package.json", "ReleaseFiles.cs", "manage.ps1", "check-database.cjs" })
            if (!seen.Contains(required)) throw new InvalidDataException("RELEASE_REQUIRED_FILE_MISSING");
        if (format >= 2)
            foreach (string required in new [] { "scripts/database-recovery.mjs", "sbom/server.cdx.json", "sbom/web.cdx.json",
                "sbom/windows-uia.cdx.json", "sbom/workspace-fs.cdx.json", "sbom/node.cdx.json" })
                if (!seen.Contains(required)) throw new InvalidDataException("RELEASE_REQUIRED_FILE_MISSING");

        // Bound simultaneous file handles and hashing work. Every listed file is still read
        // and checked against its manifest size and SHA-256 on every verification.
        var matches = new bool[paths.Length];
        var options = new ParallelOptions { MaxDegreeOfParallelism = Math.Min(8, Math.Max(1, Environment.ProcessorCount)) };
        Parallel.For(0, paths.Length, options, i =>
        {
            string path = filesToVerify[i];
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("RELEASE_REPARSE_POINT_REJECTED");
            matches[i] = HashWithSize(path, sizes[i]) == hashes[i];
        });
        for (int i = 0; i < matches.Length; i++)
            if (!matches[i]) throw new InvalidDataException("RELEASE_FILE_HASH_MISMATCH");
    }

    public static void Copy(string source, string destination, string[] paths)
    {
        foreach (string name in paths)
        {
            string target = Path.Combine(destination, name.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            File.Copy(Path.Combine(source, name.Replace('/', Path.DirectorySeparatorChar)), target, false);
        }
        File.Copy(Path.Combine(source, "release-manifest.json"), Path.Combine(destination, "release-manifest.json"), false);
    }

    // Called only after Verify has checked the complete release inventory.
    // Refuse reparse points again while traversing and before deleting entries.
    public static void RemoveVerified(string directory, string[] paths)
    {
        string root = Path.GetFullPath(directory);
        var allowed = new HashSet<string>(paths, Names);
        allowed.Add("release-manifest.json");
        var allowedDirectories = new HashSet<string>(Names);
        foreach (string path in allowed)
        {
            int slash = path.LastIndexOf('/');
            while (slash > 0)
            {
                allowedDirectories.Add(path.Substring(0, slash));
                slash = path.LastIndexOf('/', slash - 1);
            }
        }
        var directories = new List<string>();
        var files = new List<string>();
        var pending = new Stack<string>();
        pending.Push(root);
        while (pending.Count != 0)
        {
            string current = pending.Pop();
            if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("RELEASE_REPARSE_POINT_REJECTED");
            directories.Add(current);
            foreach (string entry in Directory.EnumerateFileSystemEntries(current))
            {
                FileAttributes attributes = File.GetAttributes(entry);
                if ((attributes & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("RELEASE_REPARSE_POINT_REJECTED");
                if ((attributes & FileAttributes.Directory) != 0)
                {
                    string relative = entry.Substring(root.Length + 1).Replace('\\', '/');
                    if (!allowedDirectories.Contains(relative)) throw new InvalidDataException("RELEASE_UNLISTED_FILE");
                    pending.Push(entry);
                }
                else
                {
                    string relative = entry.Substring(root.Length + 1).Replace('\\', '/');
                    if (!allowed.Remove(relative)) throw new InvalidDataException("RELEASE_UNLISTED_FILE");
                    files.Add(entry);
                }
            }
        }
        if (allowed.Count != 0) throw new InvalidDataException("RELEASE_FILE_MISSING");
        foreach (string file in files)
        {
            if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("RELEASE_REPARSE_POINT_REJECTED");
            File.Delete(file);
        }
        for (int i = directories.Count - 1; i >= 0; i--)
        {
            if ((File.GetAttributes(directories[i]) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("RELEASE_REPARSE_POINT_REJECTED");
            Directory.Delete(directories[i], false);
        }
    }
}
