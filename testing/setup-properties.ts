import * as fc from 'fast-check';

// By default, no list gets longer than ten entries, whatever its test says about the maximum.
fc.configureGlobal({ defaultSizeToMaxWhenMaxSpecified: true });
