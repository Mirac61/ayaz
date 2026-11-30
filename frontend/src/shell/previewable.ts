// Files the drawer shows while the tree cursor moves: text. Anything else is only opened on Enter.
const BINARY =
  /\.(png|jpe?g|gif|webp|avif|bmp|ico|icns|heic|tiff?|pdf|zip|t?gz|bz2|xz|7z|rar|dmg|pkg|iso|jar|war|class|o|a|so|dylib|dll|exe|bin|wasm|woff2?|ttf|otf|eot|mp[34]|m4a|mov|avi|mkv|webm|wav|flac|ogg|sqlite|db|psd|sketch|fig)$/i;

export const previewable = (path: string) => !BINARY.test(path);
