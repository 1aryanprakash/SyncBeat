# Music attribution

The repository currently includes zero seeded tracks. Add verified recordings that permit the intended use, retain their attribution, and configure Cloudinary for local file uploads.

Run `npm run seed -- path/to/verified-music.json` after reviewing each track's rights. The JSON array accepts title, artist, optional album, genre, moods, source, sourceUrl, licence, licenceUrl and attribution. Provide either audioFile relative to the manifest with mimeType, or a verified HTTPS audioUrl with durationMs. Optional coverUrl must also be licensed. The importer checks Range support for hosted audio and generates this attribution table after import.

Target 40 tracks across five or more genres. No catalogue URLs or licences have been assumed.
