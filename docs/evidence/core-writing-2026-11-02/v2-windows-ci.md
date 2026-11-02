# v2.0 Windows CI artifact — 2 November 2026

The [Windows CI run](https://github.com/therawlogs/blunted/actions/runs/41447761333) completed successfully from source commit `7bdc87a406d64f7e16d09b365fee034f5a5ea278`. It ran `npm ci`, the Node suite, frontend builds, Rust tests, the Tauri NSIS build, checksum generation, and artifact upload. This is build evidence, not native Windows installation or editorial acceptance.

The downloaded `blunted-windows-x64-unsigned` artifact contained:

| File | Bytes | SHA-256 | Local check |
| --- | ---: | --- | --- |
| `blunted_2.0.0_x64-setup.exe` | 228,571,764 | `83e19eddd46f47bef5d6547c24ba37b0aa0a857b8b3fbd873949a84f07a5d668` | Matches CI checksum; identified as a PE32 GUI NSIS self-extracting archive. |
| `blunted-win-x64-setup.zip` | 228,622,381 | `cc82204713152a10483f95b24e68f41bb2b707ae70ece0ed2765474c0899d49b` | Matches CI checksum; ZIP contains the named EXE. |
| `index.html` | 27,838,477 | `da30132117ccb0d6e96df0f4334d7c349699216cb05e6789401faf4ab9b8b81b` | Matches CI checksum. |

The CI checksum file used CRLF line endings; a byte-stream SHA-256 check parsed those lines and matched every entry. The EXE is unsigned. The owner’s [Windows native acceptance](v2-windows-owner-check.md) remains pending.

The installer was uploaded to Google Drive as file `1GUGB74zUEqkl5IObevm398wMUMOla8XB`. Drive metadata reported the same 228,571,764-byte size and an `anyone` reader permission. An unauthenticated request to Drive’s download URL returned an HTML warning that the file is too large to scan and is executable; it did not immediately return EXE bytes. The owner selected this warning page for the website's Windows button, with the extra click disclosed.

An earlier direct-download candidate used a new public Vercel Blob store, `blunted-releases` (`store_k8Hf6FDfw3EdbVaL`), connected to the existing blunted project’s production environment. Its URL was `https://k8hf6fdfw3edbval.public.blob.vercel-storage.com/blunted_2.0.0_x64-setup.exe`. An anonymous HEAD response returned HTTP 200, `Content-Disposition: attachment`, `application/octet-stream`, and `Content-Length: 228571764`. A complete anonymous HTTP/1.1 download matched the CI EXE SHA-256 exactly. The first HTTP/2 stream was interrupted and its partial hash was discarded; the successful retry is the integrity evidence. The owner later chose Google Drive for the site. After the corrected pages and GitHub release notes no longer referenced Blob, the task-created file and its one-file store were deleted. `vercel blob list-stores --all` reported no stores, and the old Blob URL returned HTTP 404. The Drive warning page still returned HTTP 200 after cleanup.

## Current direct download

The owner later requested Vercel Blob as the current host. The new public store `blunted-releases` (`store_kizrU3Cgx6vezp32`) is connected to the Blunted production project. The source EXE was rehashed locally before upload: 228,571,764 bytes and SHA-256 `83e19eddd46f47bef5d6547c24ba37b0aa0a857b8b3fbd873949a84f07a5d668`. The [new public URL](https://kizru3cgx6vezp32.public.blob.vercel-storage.com/blunted_2.0.0_x64-setup.exe) returned HTTP 200 with attachment disposition, `application/octet-stream`, and matching content length. A full anonymous HTTP/1.1 download was interrupted with 4,907,932 bytes remaining; resuming by range completed the file, which matched the original SHA-256 exactly. The live website and GitHub release now use this URL. These checks establish stored-byte integrity and direct download behavior, not Windows installation or signing acceptance.
