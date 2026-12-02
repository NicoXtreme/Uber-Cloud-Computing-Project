#!/usr/bin/env node
import { buildApp } from '../lib/app';
import { resolveConfig } from '../lib/config';

buildApp({ config: resolveConfig() });
