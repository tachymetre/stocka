import { bootstrapApplication } from '@angular/platform-browser';
import type { BootstrapContext } from '@angular/platform-browser';
import { RenderMode, provideServerRendering, withRoutes } from '@angular/ssr';
import { App } from './app/app';

/** Runs once, during the build, and writes the empty page into index.html. */
export default (context: BootstrapContext) =>
  bootstrapApplication(
    App,
    {
      providers: [
        provideServerRendering(withRoutes([{ path: '**', renderMode: RenderMode.Prerender }])),
      ],
    },
    context,
  );
