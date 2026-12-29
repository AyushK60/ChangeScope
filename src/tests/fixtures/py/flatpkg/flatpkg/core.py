"""Core runner for the flat package."""

import os

from flatpkg.helpers import join_paths


def run():
    return join_paths(os.getcwd(), "out")
